import { isAgentBrowserResultReadable } from "../AgentTool/expertWorkerRecovery.js";
import { readWordDocument, documentResultContent } from "./documentRead.js";
import { resolveModelCapability } from "../../server/services/modelCapabilityRegistryService.js";
import type { Base64ImageSource } from "@anthropic-ai/sdk/resources/index.mjs";
import { readdir, readFile as readFileAsync } from "fs/promises";
import * as path from "path";
import { posix, win32 } from "path";
import { z } from "zod/v4";
import {
  PDF_AT_MENTION_INLINE_THRESHOLD,
  PDF_EXTRACT_SIZE_THRESHOLD,
  PDF_MAX_PAGES_PER_READ,
} from "../../constants/apiLimits.js";
import { hasBinaryExtension } from "../../constants/files.js";
import { memoryFreshnessNote } from "../../memdir/memoryAge.js";
import { getFeatureValue_CACHED_MAY_BE_STALE } from "../../services/analytics/growthbook.js";
import { logEvent } from "../../services/analytics/index.js";
import {
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
  getFileExtensionForAnalytics,
} from "../../services/analytics/metadata.js";
import {
  countTokensWithAPI,
  roughTokenCountEstimationForFileType,
} from "../../services/tokenEstimation.js";
import {
  activateConditionalSkillsForPaths,
  addSkillDirectories,
  discoverSkillDirsForPaths,
} from "../../skills/loadSkillsDir.js";
import type { ToolUseContext } from "../../Tool.js";
import { buildTool, type ToolDef } from "../../Tool.js";
import { getCwd } from "../../utils/cwd.js";
import {
  isSessionResearchArtifactReadAllowed,
  isMainAgentReportHandoffRead,
  recordMainAgentReportReadPage,
} from "../../services/tools/expertTemplateFillRuntime.js";
import { getClaudeConfigHomeDir, isEnvTruthy } from "../../utils/envUtils.js";
import { getErrnoCode, isENOENT } from "../../utils/errors.js";
import {
  addLineNumbers,
  FILE_NOT_FOUND_CWD_NOTE,
  findSimilarFile,
  getFileModificationTimeAsync,
  suggestPathUnderCwd,
} from "../../utils/file.js";
import { logFileOperation } from "../../utils/fileOperationAnalytics.js";
import { formatFileSize } from "../../utils/format.js";
import { getFsImplementation } from "../../utils/fsOperations.js";
import {
  compressImageBuffer,
  compressImageBufferWithTokenLimit,
  createImageMetadataText,
  detectImageFormatFromBuffer,
  downsampleImageBufferToVisionTokenBudget,
  type ImageDimensions,
  ImageResizeError,
  maybeResizeAndDownsampleImageBuffer,
} from "../../utils/imageResizer.js";
import { lazySchema } from "../../utils/lazySchema.js";
import { logError } from "../../utils/log.js";
import { isAutoMemFile } from "../../utils/memoryFileDetection.js";
import { createRuntimeUserMessage } from "../../utils/messages.js";
import { getCanonicalName, getMainLoopModel } from "../../utils/model/model.js";
import {
  mapNotebookCellsToToolResult,
  readNotebook,
} from "../../utils/notebook.js";
import { expandPath } from "../../utils/path.js";
import { extractPDFPages, getPDFPageCount, readPDF } from "../../utils/pdf.js";
import {
  isPDFExtension,
  isPDFSupported,
  parsePDFPageRange,
} from "../../utils/pdfUtils.js";
import {
  checkReadPermissionForTool,
  matchingRuleForInput,
} from "../../utils/permissions/filesystem.js";
import type { PermissionDecision } from "../../utils/permissions/PermissionResult.js";
import { matchWildcardPattern } from "../../utils/permissions/shellRuleMatching.js";
import { readFileInRange } from "../../utils/readFileInRange.js";
import { semanticNumber } from "../../utils/semanticNumber.js";
import { jsonStringify } from "../../utils/slowOperations.js";
import { BASH_TOOL_NAME } from "../BashTool/toolName.js";
import { getDefaultFileReadingLimits } from "./limits.js";
import {
  DESCRIPTION,
  FILE_READ_TOOL_NAME,
  FILE_UNCHANGED_STUB,
  LINE_FORMAT_INSTRUCTION,
  OFFSET_INSTRUCTION_DEFAULT,
  OFFSET_INSTRUCTION_TARGETED,
  renderPromptTemplate,
} from "./prompt.js";
import {
  getToolUseSummary,
  renderToolResultMessage,
  renderToolUseErrorMessage,
  renderToolUseMessage,
  renderToolUseTag,
  userFacingName,
} from "./UI.js";

// Device files that would hang the process: infinite output or blocking input.
// Checked by path only (no I/O). Safe devices like /dev/null are intentionally omitted.
const BLOCKED_DEVICE_PATHS = new Set([
  // Infinite output — never reach EOF
  "/dev/zero",
  "/dev/random",
  "/dev/urandom",
  "/dev/full",
  // Blocks waiting for input
  "/dev/stdin",
  "/dev/tty",
  "/dev/console",
  // Nonsensical to read
  "/dev/stdout",
  "/dev/stderr",
  // fd aliases for stdin/stdout/stderr
  "/dev/fd/0",
  "/dev/fd/1",
  "/dev/fd/2",
]);

function isBlockedDevicePath(filePath: string): boolean {
  if (BLOCKED_DEVICE_PATHS.has(filePath)) return true;
  // /proc/self/fd/0-2 and /proc/<pid>/fd/0-2 are Linux aliases for stdio
  if (
    filePath.startsWith("/proc/") &&
    (filePath.endsWith("/fd/0") ||
      filePath.endsWith("/fd/1") ||
      filePath.endsWith("/fd/2"))
  )
    return true;
  return false;
}

const EXPERT_EVIDENCE_RESEARCH_AGENT_TYPE = "expert-evidence-researcher";

function normalizeEvidenceMaterialPath(filePath: string): string {
  const absolutePath = path.resolve(getCwd(), filePath);
  return process.platform === "win32"
    ? absolutePath.toLowerCase()
    : absolutePath;
}

function isSameOrDescendantPath(
  candidatePath: string,
  parentPath: string,
): boolean {
  const relativePath = path.relative(parentPath, candidatePath);
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  );
}

/**
 * The commercial-research evidence agent may read only material the user explicitly
 * attached to the conversation. This prevents a no-material research task from
 * probing workspace defaults such as README.md or index.html.
 */
export function isExpertEvidenceResearchReadAllowed(
  filePath: string,
  messages: ToolUseContext["messages"],
): boolean {
  const normalizedFilePath = normalizeEvidenceMaterialPath(filePath);

  return messages.some((message) => {
    if (message.type !== "attachment") return false;

    const attachment = message.attachment;
    switch (attachment.type) {
      // These attachment types originate from an explicit user @-mention and
      // remain valid if a conversation is compacted.
      case "file":
      case "compact_file_reference":
      case "pdf_reference":
        return (
          normalizeEvidenceMaterialPath(attachment.filename) ===
          normalizedFilePath
        );
      case "directory":
        return isSameOrDescendantPath(
          normalizedFilePath,
          normalizeEvidenceMaterialPath(attachment.path),
        );
      default:
        return false;
    }
  });
}

/**
 * File-first research is an explicit, session-scoped exception to the normal
 * evidence-agent attachment rule. Researchers may Read the declared brief and
 * a declared researcher report so they can verify their own successful Write;
 * runAgent narrows that report to the task-assigned path. Arbitrary workDir
 * discovery remains denied.
 */
export function isExpertEvidenceResearchSessionReadAllowed(
  filePath: string,
  messages: ToolUseContext["messages"],
): boolean {
  return isSessionResearchArtifactReadAllowed(filePath, ["research-brief", "researcher-report"]) ||
    isExpertEvidenceResearchReadAllowed(filePath, messages);
}

// Narrow no-break space (U+202F) used by some macOS versions in screenshot filenames
const THIN_SPACE = String.fromCharCode(8239);

/**
 * Resolves macOS screenshot paths that may have different space characters.
 * macOS uses either regular space or thin space (U+202F) before AM/PM in screenshot
 * filenames depending on the macOS version. This function tries the alternate space
 * character if the file doesn't exist with the given path.
 *
 * @param filePath - The normalized file path to resolve
 * @returns The path to the actual file on disk (may differ in space character)
 */
/**
 * For macOS screenshot paths with AM/PM, the space before AM/PM may be a
 * regular space or a thin space depending on the macOS version.  Returns
 * the alternate path to try if the original doesn't exist, or undefined.
 */
function getAlternateScreenshotPath(filePath: string): string | undefined {
  const filename = path.basename(filePath);
  const amPmPattern = /^(.+)([ \u202F])(AM|PM)(\.png)$/;
  const match = filename.match(amPmPattern);
  if (!match) return undefined;

  const currentSpace = match[2];
  const alternateSpace = currentSpace === " " ? THIN_SPACE : " ";
  return filePath.replace(
    `${currentSpace}${match[3]}${match[4]}`,
    `${alternateSpace}${match[3]}${match[4]}`,
  );
}

// File read listeners - allows other services to be notified when files are read
type FileReadListener = (filePath: string, content: string) => void;
const fileReadListeners: FileReadListener[] = [];

export function registerFileReadListener(
  listener: FileReadListener,
): () => void {
  fileReadListeners.push(listener);
  return () => {
    const i = fileReadListeners.indexOf(listener);
    if (i >= 0) fileReadListeners.splice(i, 1);
  };
}

type FileReadTokenRecovery = {
  filePath: string;
  totalLines: number;
  totalBytes: number;
  longestLineBytes: number;
  preview?: {
    content: string;
    bytes: number;
  };
};

const JSON_RECOVERY_MAX_LINES = 20;
const JSON_RECOVERY_MIN_LINE_BYTES = 16 * 1024;
const JSON_RECOVERY_PREVIEW_BYTES = 768;
const JSON_RECOVERY_WINDOW_BYTES = 4096;

function getLongestLine(content: string): { content: string; bytes: number } {
  let start = 0;
  let longestStart = 0;
  let longestEnd = 0;
  let longestBytes = 0;

  const consider = (end: number) => {
    const line = content.slice(start, end);
    const lineBytes = Buffer.byteLength(line, "utf8");
    if (lineBytes > longestBytes) {
      longestStart = start;
      longestEnd = end;
      longestBytes = lineBytes;
    }
  };

  for (let index = 0; index < content.length; index++) {
    if (content.charCodeAt(index) === 10) {
      consider(index);
      start = index + 1;
    }
  }
  consider(content.length);

  return {
    content: content.slice(longestStart, longestEnd),
    bytes: longestBytes,
  };
}

function clipUtf8Preview(
  content: string,
  maxBytes: number,
): { content: string; bytes: number } {
  let bytes = 0;
  let end = 0;

  for (const character of content) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (bytes + characterBytes > maxBytes) break;
    bytes += characterBytes;
    end += character.length;
  }

  return { content: content.slice(0, end), bytes };
}

function isJsonLikeText(ext: string, content: string): boolean {
  return ext === "json" || ext === "jsonl" || /^[\s]*[\[{]/.test(content);
}

function createFileReadTokenRecovery(
  filePath: string,
  ext: string,
  content: string,
  totalLines: number,
  totalBytes: number,
): FileReadTokenRecovery {
  const longestLine = getLongestLine(content);
  const hasCompactJsonShape =
    totalLines <= JSON_RECOVERY_MAX_LINES &&
    longestLine.bytes >= JSON_RECOVERY_MIN_LINE_BYTES &&
    isJsonLikeText(ext, content);

  return {
    filePath,
    totalLines,
    totalBytes,
    longestLineBytes: longestLine.bytes,
    ...(hasCompactJsonShape
      ? {
          preview: clipUtf8Preview(
            longestLine.content,
            JSON_RECOVERY_PREVIEW_BYTES,
          ),
        }
      : {}),
  };
}

function createByteWindowCommand(filePath: string): string {
  const encodedFilePath = Buffer.from(filePath, "utf8").toString("base64");
  return `python -c "import base64; from pathlib import Path; p = Path(base64.b64decode('${encodedFilePath}').decode('utf-8')); f = p.open('rb'); f.seek(0); print(f.read(${JSON_RECOVERY_WINDOW_BYTES}).decode('utf-8', 'replace'))"`;
}

function createMaxFileReadTokenExceededMessage(
  tokenCount: number,
  maxTokens: number,
  recovery?: FileReadTokenRecovery,
): string {
  const prefix = `File content (${tokenCount} tokens) exceeds maximum allowed tokens (${maxTokens}).`;
  if (!recovery) {
    return `${prefix} Use offset and limit parameters to read specific portions of the file, or search for specific content instead of reading the whole file.`;
  }

  const recoveryMessage =
    ` Read metadata: totalLines=${recovery.totalLines}, totalBytes=${recovery.totalBytes}, longestLineBytes=${recovery.longestLineBytes}.` +
    " Read's limit parameter is a line count, not a byte or character budget. It cannot split the longest line, so retrying with limit: 400 will not recover a one-line oversized record.";
  const byteWindowCommand = createByteWindowCommand(recovery.filePath);

  if (recovery.preview) {
    return (
      prefix +
      recoveryMessage +
      ` This looks like compact JSON with few lines. Bounded data preview of the first ${recovery.preview.bytes} UTF-8 bytes of its longest line (escaped and truncated; it may not be valid JSON): ${JSON.stringify(recovery.preview.content)}.` +
      ` To inspect the next safe segment, use Bash to run ${byteWindowCommand}; then change f.seek(0) to f.seek(${JSON_RECOVERY_WINDOW_BYTES}) for the next ${JSON_RECOVERY_WINDOW_BYTES}-byte window.`
    );
  }

  return (
    prefix +
    recoveryMessage +
    ` Use offset and limit only to select complete lines. If the needed data is inside the long line, use Bash to run ${byteWindowCommand} for a bounded ${JSON_RECOVERY_WINDOW_BYTES}-byte preview.`
  );
}

export class MaxFileReadTokenExceededError extends Error {
  constructor(
    public tokenCount: number,
    public maxTokens: number,
    recovery?: FileReadTokenRecovery,
  ) {
    super(
      createMaxFileReadTokenExceededMessage(tokenCount, maxTokens, recovery),
    );
    this.name = "MaxFileReadTokenExceededError";
  }
}

// Common image extensions
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

/**
 * Detects if a file path is a session-related file for analytics logging.
 * Only matches files within the Claude config directory (e.g., ~/.claude).
 * Returns the type of session file or null if not a session file.
 */
function detectSessionFileType(
  filePath: string,
): "session_memory" | "session_transcript" | null {
  const configDir = getClaudeConfigHomeDir();

  // Only match files within the Claude config directory
  if (!filePath.startsWith(configDir)) {
    return null;
  }

  // Normalize path to use forward slashes for consistent matching across platforms
  const normalizedPath = filePath.split(win32.sep).join(posix.sep);

  // Session memory files: ~/.claude/session-memory/*.md (including summary.md)
  if (
    normalizedPath.includes("/session-memory/") &&
    normalizedPath.endsWith(".md")
  ) {
    return "session_memory";
  }

  // Session JSONL transcript files: ~/.claude/projects/*/*.jsonl
  if (
    normalizedPath.includes("/projects/") &&
    normalizedPath.endsWith(".jsonl")
  ) {
    return "session_transcript";
  }

  return null;
}

const inputSchema = lazySchema(() =>
  z.strictObject({
    file_path: z.string().describe("The absolute path to the file to read"),
    offset: semanticNumber(z.number().int().nonnegative().optional()).describe(
      "The line number to start reading from. Only provide if the file is too large to read at once",
    ),
    limit: semanticNumber(z.number().int().positive().optional()).describe(
      "The number of lines to read. Only provide if the file is too large to read at once.",
    ),
    pages: z
      .string()
      .optional()
      .describe(
        `Page range for PDF files (e.g., "1-5", "3", "10-20"). Only applicable to PDF files. Maximum ${PDF_MAX_PAGES_PER_READ} pages per request.`,
      ),
  }),
);
type InputSchema = ReturnType<typeof inputSchema>;

export type Input = z.infer<InputSchema>;

const outputSchema = lazySchema(() => {
  // Define the media types supported for images
  const imageMediaTypes = z.enum([
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
  ]);

  return z.discriminatedUnion("type", [
    z.object({
      type: z.literal("document"),
      file: z.object({
        filePath: z.string(), contentHash: z.string(), totalBlocks: z.number(), startBlock: z.number(),
        nextOffset: z.number().nullable(), remainingBlocks: z.number(), unreadImages: z.number(), warnings: z.array(z.string()),
        blocks: z.array(z.object({
          position: z.number(), kind: z.enum(["paragraph", "heading", "table", "image"]), text: z.string(),
          imagePath: z.string().optional(), unreadReason: z.string().optional(),
          image: z.object({ base64: z.string(), type: imageMediaTypes, originalSize: z.number(),
            dimensions: z.object({ originalWidth: z.number().optional(), originalHeight: z.number().optional(), displayWidth: z.number().optional(), displayHeight: z.number().optional() }).optional(),
          }).optional(),
        })),
      }),
    }),
    z.object({
      type: z.literal("text"),
      file: z.object({
        filePath: z.string().describe("The path to the file that was read"),
        content: z.string().describe("The content of the file"),
        numLines: z
          .number()
          .describe("Number of lines in the returned content"),
        startLine: z.number().describe("The starting line number"),
        totalLines: z.number().describe("Total number of lines in the file"),
      }),
    }),
    z.object({
      type: z.literal("image"),
      file: z.object({
        base64: z.string().describe("Base64-encoded image data"),
        type: imageMediaTypes.describe("The MIME type of the image"),
        originalSize: z.number().describe("Original file size in bytes"),
        dimensions: z
          .object({
            originalWidth: z
              .number()
              .optional()
              .describe("Original image width in pixels"),
            originalHeight: z
              .number()
              .optional()
              .describe("Original image height in pixels"),
            displayWidth: z
              .number()
              .optional()
              .describe("Displayed image width in pixels (after resizing)"),
            displayHeight: z
              .number()
              .optional()
              .describe("Displayed image height in pixels (after resizing)"),
          })
          .optional()
          .describe("Image dimension info for coordinate mapping"),
      }),
    }),
    z.object({
      type: z.literal("notebook"),
      file: z.object({
        filePath: z.string().describe("The path to the notebook file"),
        cells: z.array(z.any()).describe("Array of notebook cells"),
      }),
    }),
    z.object({
      type: z.literal("pdf"),
      file: z.object({
        filePath: z.string().describe("The path to the PDF file"),
        base64: z.string().describe("Base64-encoded PDF data"),
        originalSize: z.number().describe("Original file size in bytes"),
      }),
    }),
    z.object({
      type: z.literal("parts"),
      file: z.object({
        filePath: z.string().describe("The path to the PDF file"),
        originalSize: z.number().describe("Original file size in bytes"),
        count: z.number().describe("Number of pages extracted"),
        outputDir: z
          .string()
          .describe("Directory containing extracted page images"),
      }),
    }),
    z.object({
      type: z.literal("file_unchanged"),
      file: z.object({
        filePath: z.string().describe("The path to the file"),
      }),
    }),
  ]);
});
type OutputSchema = ReturnType<typeof outputSchema>;

export type Output = z.infer<OutputSchema>;

export const FileReadTool = buildTool({
  name: FILE_READ_TOOL_NAME,
  searchHint: "read files, images, PDFs, notebooks",
  // Output is bounded by maxTokens (validateContentTokens). Persisting to a
  // file the model reads back with Read is circular — never persist.
  maxResultSizeChars: Infinity,
  strict: true,
  async description() {
    return DESCRIPTION;
  },
  async prompt() {
    const limits = getDefaultFileReadingLimits();
    const maxSizeInstruction = limits.includeMaxSizeInPrompt
      ? `. Files larger than ${formatFileSize(limits.maxSizeBytes)} will return an error; use offset and limit for larger files`
      : "";
    const offsetInstruction = limits.targetedRangeNudge
      ? OFFSET_INSTRUCTION_TARGETED
      : OFFSET_INSTRUCTION_DEFAULT;
    return renderPromptTemplate(
      pickLineFormatInstruction(),
      maxSizeInstruction,
      offsetInstruction,
    );
  },
  get inputSchema(): InputSchema {
    return inputSchema();
  },
  get outputSchema(): OutputSchema {
    return outputSchema();
  },
  userFacingName,
  getToolUseSummary,
  getActivityDescription(input) {
    const summary = getToolUseSummary(input);
    return summary ? `Reading ${summary}` : "Reading file";
  },
  isConcurrencySafe() {
    return true;
  },
  isReadOnly() {
    return true;
  },
  toAutoClassifierInput(input) {
    return input.file_path;
  },
  isSearchOrReadCommand() {
    return { isSearch: false, isRead: true };
  },
  getPath({ file_path }): string {
    return file_path || getCwd();
  },
  backfillObservableInput(input) {
    // hooks.mdx documents file_path as absolute; expand so hook allowlists
    // can't be bypassed via ~ or relative paths.
    if (typeof input.file_path === "string") {
      input.file_path = expandPath(input.file_path);
    }
  },
  async preparePermissionMatcher({ file_path }) {
    return (pattern) => matchWildcardPattern(pattern, file_path);
  },
  async checkPermissions(input, context): Promise<PermissionDecision> {
    if (
      context.agentType === EXPERT_EVIDENCE_RESEARCH_AGENT_TYPE &&
      !isExpertEvidenceResearchSessionReadAllowed(input.file_path, context.messages) &&
      !isAgentBrowserResultReadable(input, context.agentId)
    ) {
      return {
        behavior: "deny",
        message:
          "The evidence-research subagent may only Read the declared session research brief or files/directories explicitly attached by the user. No permitted material is available for this path; do not probe workspace files such as README.md or index.html.",
        decisionReason: {
          type: "other",
          reason:
            "Evidence-research Read is limited to explicit user attachments.",
        },
      };
    }

    const appState = context.getAppState();
    return checkReadPermissionForTool(
      FileReadTool,
      input,
      appState.toolPermissionContext,
    );
  },
  renderToolUseMessage,
  renderToolUseTag,
  renderToolResultMessage,
  // UI.tsx:140 — ALL types render summary chrome only: "Read N lines",
  // "Read image (42KB)". Never the content itself. The model-facing
  // serialization (below) sends content + CYBER_RISK_MITIGATION_REMINDER
  // + line prefixes; UI shows none of it. Nothing to index. Caught by
  // the render-fidelity test when this initially claimed file.content.
  extractSearchText() {
    return "";
  },
  renderToolUseErrorMessage,
  async validateInput({ file_path, pages }, toolUseContext: ToolUseContext) {
    // Validate pages parameter (pure string parsing, no I/O)
    if (pages !== undefined) {
      const parsed = parsePDFPageRange(pages);
      if (!parsed) {
        return {
          result: false,
          message: `Invalid pages parameter: "${pages}". Use formats like "1-5", "3", or "10-20". Pages are 1-indexed.`,
          errorCode: 7,
        };
      }
      const rangeSize =
        parsed.lastPage === Infinity
          ? PDF_MAX_PAGES_PER_READ + 1
          : parsed.lastPage - parsed.firstPage + 1;
      if (rangeSize > PDF_MAX_PAGES_PER_READ) {
        return {
          result: false,
          message: `Page range "${pages}" exceeds maximum of ${PDF_MAX_PAGES_PER_READ} pages per request. Please use a smaller range.`,
          errorCode: 8,
        };
      }
    }

    // Path expansion + deny rule check (no I/O)
    const fullFilePath = expandPath(file_path);

    const appState = toolUseContext.getAppState();
    const denyRule = matchingRuleForInput(
      fullFilePath,
      appState.toolPermissionContext,
      "read",
      "deny",
    );
    if (denyRule !== null) {
      return {
        result: false,
        message:
          "File is in a directory that is denied by your permission settings.",
        errorCode: 1,
      };
    }

    // SECURITY: UNC path check (no I/O) — defer filesystem operations
    // until after user grants permission to prevent NTLM credential leaks
    const isUncPath =
      fullFilePath.startsWith("\\\\") || fullFilePath.startsWith("//");
    if (isUncPath) {
      return { result: true };
    }

    // Binary extension check (string check on extension only, no I/O).
    // PDF, images, and SVG are excluded - this tool renders them natively.
    const ext = path.extname(fullFilePath).toLowerCase();
    if (
      hasBinaryExtension(fullFilePath) &&
      ext !== ".docx" &&
      !isPDFExtension(ext) &&
      !IMAGE_EXTENSIONS.has(ext.slice(1))
    ) {
      return {
        result: false,
        message: `This tool cannot read binary files. The file appears to be a binary ${ext} file. Please use appropriate tools for binary file analysis.`,
        errorCode: 4,
      };
    }

    // Block specific device files that would hang (infinite output or blocking input).
    // This is a path-based check with no I/O — safe special files like /dev/null are allowed.
    if (isBlockedDevicePath(fullFilePath)) {
      return {
        result: false,
        message: `Cannot read '${file_path}': this device file would block or produce infinite output.`,
        errorCode: 9,
      };
    }

    return { result: true };
  },
  async call(
    { file_path, offset = 1, limit = undefined, pages },
    context,
    _canUseTool?,
    parentMessage?,
  ) {
    const { readFileState, fileReadingLimits } = context;

    const defaults = getDefaultFileReadingLimits();
    const maxSizeBytes =
      fileReadingLimits?.maxSizeBytes ?? defaults.maxSizeBytes;
    const maxTokens = fileReadingLimits?.maxTokens ?? defaults.maxTokens;

    // Telemetry: track when callers override default read limits.
    // Only fires on override (low volume) — event count = override frequency.
    if (fileReadingLimits !== undefined) {
      logEvent("tengu_file_read_limits_override", {
        hasMaxTokens: fileReadingLimits.maxTokens !== undefined,
        hasMaxSizeBytes: fileReadingLimits.maxSizeBytes !== undefined,
      });
    }

    const ext = path.extname(file_path).toLowerCase().slice(1);
    // Use expandPath for consistent path normalization with FileEditTool/FileWriteTool
    // (especially handles whitespace trimming and Windows path separators)
    const fullFilePath = expandPath(file_path);

    // Dedup: if we've already read this exact range and the file hasn't
    // changed on disk, return a stub instead of re-sending the full content.
    // The earlier Read tool_result is still in context — two full copies
    // waste cache_creation tokens on every subsequent turn. BQ proxy shows
    // ~18% of Read calls are same-file collisions (up to 2.64% of fleet
    // cache_creation). Only applies to text/notebook reads — images/PDFs
    // aren't cached in readFileState so won't match here.
    //
    // Ant soak: 1,734 dedup hits in 2h, no Read error regression.
    // Killswitch pattern: GB can disable if the stub message confuses
    // the model externally.
    // 3P default: killswitch off = dedup enabled. Client-side only — no
    // server support needed, safe for Bedrock/Vertex/Foundry.
    const dedupKillswitch = getFeatureValue_CACHED_MAY_BE_STALE(
      "tengu_read_dedup_killswitch",
      false,
    );
    const existingState = dedupKillswitch || (!context.agentType && isMainAgentReportHandoffRead(fullFilePath))
      ? undefined
      : readFileState.get(fullFilePath);
    // Only dedup entries that came from a prior Read (offset is always set
    // by Read). Edit/Write store offset=undefined — their readFileState
    // entry reflects post-edit mtime, so deduping against it would wrongly
    // point the model at the pre-edit Read content.
    if (
      existingState &&
      !existingState.isPartialView &&
      existingState.offset !== undefined
    ) {
      const rangeMatch =
        existingState.offset === offset && existingState.limit === limit;
      if (rangeMatch) {
        try {
          const mtimeMs = await getFileModificationTimeAsync(fullFilePath);
          if (mtimeMs === existingState.timestamp) {
            const analyticsExt = getFileExtensionForAnalytics(fullFilePath);
            logEvent("tengu_file_read_dedup", {
              ...(analyticsExt !== undefined && { ext: analyticsExt }),
            });
            return {
              data: {
                type: "file_unchanged" as const,
                file: { filePath: file_path },
              },
            };
          }
        } catch {
          // stat failed — fall through to full read
        }
      }
    }

    // Discover skills from this file's path (fire-and-forget, non-blocking)
    // Skip in simple mode - no skills available
    const cwd = getCwd();
    if (!isEnvTruthy(process.env.CLAUDE_CODE_SIMPLE)) {
      const newSkillDirs = await discoverSkillDirsForPaths([fullFilePath], cwd);
      if (newSkillDirs.length > 0) {
        // Store discovered dirs for attachment display
        for (const dir of newSkillDirs) {
          context.dynamicSkillDirTriggers?.add(dir);
        }
        // Don't await - let skill loading happen in the background
        addSkillDirectories(newSkillDirs).catch(() => {});
      }

      // Activate conditional skills whose path patterns match this file
      activateConditionalSkillsForPaths([fullFilePath], cwd);
    }

    try {
      return await callInner(
        file_path,
        fullFilePath,
        fullFilePath,
        ext,
        offset,
        limit,
        pages,
        maxSizeBytes,
        maxTokens,
        readFileState,
        context,
        parentMessage?.message.id,
      );
    } catch (error) {
      // Handle file-not-found: suggest similar files
      const code = getErrnoCode(error);
      if (code === "ENOENT") {
        // macOS screenshots may use a thin space or regular space before
        // AM/PM — try the alternate before giving up.
        const altPath = getAlternateScreenshotPath(fullFilePath);
        if (altPath) {
          try {
            return await callInner(
              file_path,
              fullFilePath,
              altPath,
              ext,
              offset,
              limit,
              pages,
              maxSizeBytes,
              maxTokens,
              readFileState,
              context,
              parentMessage?.message.id,
            );
          } catch (altError) {
            if (!isENOENT(altError)) {
              throw altError;
            }
            // Alt path also missing — fall through to friendly error
          }
        }

        const similarFilename = findSimilarFile(fullFilePath);
        const cwdSuggestion = await suggestPathUnderCwd(fullFilePath);
        let message = `File does not exist. ${FILE_NOT_FOUND_CWD_NOTE} ${getCwd()}.`;
        if (cwdSuggestion) {
          message += ` Did you mean ${cwdSuggestion}?`;
        } else if (similarFilename) {
          message += ` Did you mean ${similarFilename}?`;
        }
        throw new Error(message);
      }
      throw error;
    }
  },
  mapToolResultToToolResultBlockParam(data, toolUseID) {
    switch (data.type) {
      case "document":
        return { tool_use_id: toolUseID, type: "tool_result", content: documentResultContent(data) };
      case "image": {
        return {
          tool_use_id: toolUseID,
          type: "tool_result",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                data: data.file.base64,
                media_type: data.file.type,
              },
            },
          ],
        };
      }
      case "notebook":
        return mapNotebookCellsToToolResult(data.file.cells, toolUseID);
      case "pdf":
        // Return PDF metadata only - the actual content is sent as a supplemental DocumentBlockParam
        return {
          tool_use_id: toolUseID,
          type: "tool_result",
          content: `PDF file read: ${data.file.filePath} (${formatFileSize(data.file.originalSize)})`,
        };
      case "parts":
        // Extracted page images are read and sent as image blocks in mapToolResultToAPIMessage
        return {
          tool_use_id: toolUseID,
          type: "tool_result",
          content: `PDF pages extracted: ${data.file.count} page(s) from ${data.file.filePath} (${formatFileSize(data.file.originalSize)})`,
        };
      case "file_unchanged":
        return {
          tool_use_id: toolUseID,
          type: "tool_result",
          content: FILE_UNCHANGED_STUB,
        };
      case "text": {
        let content: string;

        if (data.file.content) {
          content =
            memoryFileFreshnessPrefix(data) +
            formatFileLines(data.file) +
            (shouldIncludeFileReadMitigation()
              ? CYBER_RISK_MITIGATION_REMINDER
              : "");
        } else {
          // Determine the appropriate warning message
          content =
            data.file.totalLines === 0
              ? "<system-reminder>Warning: the file exists but the contents are empty.</system-reminder>"
              : `<system-reminder>Warning: the file exists but is shorter than the provided offset (${data.file.startLine}). The file has ${data.file.totalLines} lines.</system-reminder>`;
        }

        return {
          tool_use_id: toolUseID,
          type: "tool_result",
          content,
        };
      }
    }
  },
} satisfies ToolDef<InputSchema, Output>);

function pickLineFormatInstruction(): string {
  return LINE_FORMAT_INSTRUCTION;
}

/** Format file content with line numbers. */
function formatFileLines(file: { content: string; startLine: number }): string {
  return addLineNumbers(file);
}

export const CYBER_RISK_MITIGATION_REMINDER =
  "\n\n<system-reminder>\nWhenever you read a file, you should consider whether it would be considered malware. You CAN and SHOULD provide analysis of malware, what it is doing. But you MUST refuse to improve or augment the code. You can still analyze existing code, write reports, or answer questions about the code behavior.\n</system-reminder>\n";

// Models where cyber risk mitigation should be skipped
const MITIGATION_EXEMPT_MODELS = new Set(["claude-opus-4-7"]);

function shouldIncludeFileReadMitigation(): boolean {
  const shortName = getCanonicalName(getMainLoopModel());
  return !MITIGATION_EXEMPT_MODELS.has(shortName);
}

/**
 * Side-channel from call() to mapToolResultToToolResultBlockParam: mtime
 * of auto-memory files, keyed by the `data` object identity. Avoids
 * adding a presentation-only field to the output schema (which flows
 * into SDK types) and avoids sync fs in the mapper. WeakMap auto-GCs
 * when the data object becomes unreachable after rendering.
 */
const memoryFileMtimes = new WeakMap<object, number>();

function memoryFileFreshnessPrefix(data: object): string {
  const mtimeMs = memoryFileMtimes.get(data);
  if (mtimeMs === undefined) return "";
  return memoryFreshnessNote(mtimeMs);
}

async function validateContentTokens(
  content: string,
  ext: string,
  maxTokens?: number,
  createRecovery?: () => FileReadTokenRecovery | undefined,
): Promise<void> {
  const effectiveMaxTokens =
    maxTokens ?? getDefaultFileReadingLimits().maxTokens;

  const tokenEstimate = roughTokenCountEstimationForFileType(content, ext);
  if (!tokenEstimate || tokenEstimate <= effectiveMaxTokens / 4) return;

  const tokenCount = await countTokensWithAPI(content);
  const effectiveCount = tokenCount ?? tokenEstimate;

  if (effectiveCount > effectiveMaxTokens) {
    throw new MaxFileReadTokenExceededError(
      effectiveCount,
      effectiveMaxTokens,
      createRecovery?.(),
    );
  }
}

type ImageResult = {
  type: "image";
  file: {
    base64: string;
    type: Base64ImageSource["media_type"];
    originalSize: number;
    dimensions?: ImageDimensions;
  };
};

// This is a transport/context guard, not a visual-token estimate. A full PNG can
// be modest in pixel area yet still make a long provider conversation overflow.
const MAX_IMAGE_TOOL_RESULT_BYTES = 192 * 1024;
const MAX_IMAGE_TOOL_RESULT_REVIEW_TOKENS = 768;

function createImageResponse(
  buffer: Buffer,
  mediaType: string,
  originalSize: number,
  dimensions?: ImageDimensions,
): ImageResult {
  return {
    type: "image",
    file: {
      base64: buffer.toString("base64"),
      type: `image/${mediaType}` as Base64ImageSource["media_type"],
      originalSize,
      dimensions,
    },
  };
}

function decodedImagePayloadBytes(base64: string): number {
  return Buffer.from(base64, "base64").length;
}

async function enforceImageToolResultPayloadLimit(
  result: ImageResult,
  imageBuffer: Buffer,
  originalSize: number,
  detectedFormat: string,
): Promise<ImageResult> {
  if (decodedImagePayloadBytes(result.file.base64) <= MAX_IMAGE_TOOL_RESULT_BYTES) {
    return result;
  }

  let preview: ImageResult;
  try {
    const downsampled = await downsampleImageBufferToVisionTokenBudget(
      imageBuffer,
      originalSize,
      detectedFormat,
      MAX_IMAGE_TOOL_RESULT_REVIEW_TOKENS,
    );
    preview = createImageResponse(
      downsampled.buffer,
      downsampled.mediaType,
      originalSize,
      downsampled.dimensions,
    );
  } catch (error) {
    logError(error);
    throw new ImageResizeError(
      `Image file is too large to attach safely as visual input (${formatFileSize(originalSize)}). ` +
        "The host could not create a bounded review preview. " +
        "Preview processing failed, not image generation. Repair the desktop image runtime and retry Read of this existing file; do not regenerate or change the image Provider. " +
        (error instanceof Error && error.message.includes("IMAGE_PROCESSOR_") ? error.message : ""),
    );
  }

  if (decodedImagePayloadBytes(preview.file.base64) <= MAX_IMAGE_TOOL_RESULT_BYTES) {
    return preview;
  }

  try {
    const compressed = await compressImageBuffer(
      Buffer.from(preview.file.base64, "base64"),
      MAX_IMAGE_TOOL_RESULT_BYTES,
      preview.file.type,
    );
    if (decodedImagePayloadBytes(compressed.base64) > MAX_IMAGE_TOOL_RESULT_BYTES) {
      throw new ImageResizeError("Image compression exceeded the bounded review preview limit.");
    }
    return {
      type: "image",
      file: {
        base64: compressed.base64,
        type: compressed.mediaType,
        originalSize,
        dimensions: preview.file.dimensions,
      },
    };
  } catch (error) {
    logError(error);
    throw new ImageResizeError(
      `Image file is too large to attach safely as visual input (${formatFileSize(originalSize)}). ` +
        "The host could not compress the bounded review preview.",
    );
  }
}

function estimateVisionImageTokens(
  dimensions?: ImageDimensions,
): number | null {
  const width = dimensions?.displayWidth;
  const height = dimensions?.displayHeight;
  if (!width || !height || width <= 0 || height <= 0) {
    return null;
  }
  // Image blocks are charged by visual area, not by their base64 text length.
  return Math.ceil((width * height) / 750);
}

/**
 * Inner implementation of call, separated to allow ENOENT handling in the outer call.
 */
async function callInner(
  file_path: string,
  fullFilePath: string,
  resolvedFilePath: string,
  ext: string,
  offset: number,
  limit: number | undefined,
  pages: string | undefined,
  maxSizeBytes: number,
  maxTokens: number,
  readFileState: ToolUseContext["readFileState"],
  context: ToolUseContext,
  messageId: string | undefined,
): Promise<{
  data: Output;
  newMessages?: ReturnType<typeof createRuntimeUserMessage>[];
}> {
  if (ext === "docx") {
    if (pages !== undefined) throw new Error("Word documents use block offset and limit; pages is only supported for PDF");
    const capability = await resolveModelCapability({ modelId: context.options.mainLoopModel || getMainLoopModel() });
    const data = await readWordDocument(resolvedFilePath, {
      offset, limit: limit ?? 2000, maxTokens, maxSizeBytes,
      imageInput: capability.capabilities.imageInput, capabilityKnown: capability.imageInputKnown === true,
      readImage: readImageWithTokenBudget,
    });
    logFileOperation({ operation: "read", tool: "FileReadTool", filePath: fullFilePath });
    return { data };
  }
  // --- Notebook ---
  if (ext === "ipynb") {
    const cells = await readNotebook(resolvedFilePath);
    const cellsJson = jsonStringify(cells);

    const cellsJsonBytes = Buffer.byteLength(cellsJson);
    if (cellsJsonBytes > maxSizeBytes) {
      throw new Error(
        `Notebook content (${formatFileSize(cellsJsonBytes)}) exceeds maximum allowed size (${formatFileSize(maxSizeBytes)}). ` +
          `Use ${BASH_TOOL_NAME} with jq to read specific portions:\n` +
          `  cat "${file_path}" | jq '.cells[:20]' # First 20 cells\n` +
          `  cat "${file_path}" | jq '.cells[100:120]' # Cells 100-120\n` +
          `  cat "${file_path}" | jq '.cells | length' # Count total cells\n` +
          `  cat "${file_path}" | jq '.cells[] | select(.cell_type=="code") | .source' # All code sources`,
      );
    }

    await validateContentTokens(cellsJson, ext, maxTokens);

    // Get mtime via async stat (single call, no prior existence check)
    const stats = await getFsImplementation().stat(resolvedFilePath);
    readFileState.set(fullFilePath, {
      content: cellsJson,
      timestamp: Math.floor(stats.mtimeMs),
      offset,
      limit,
    });
    context.nestedMemoryAttachmentTriggers?.add(fullFilePath);

    const data = {
      type: "notebook" as const,
      file: { filePath: file_path, cells },
    };

    logFileOperation({
      operation: "read",
      tool: "FileReadTool",
      filePath: fullFilePath,
      content: cellsJson,
    });

    return { data };
  }

  // --- Image (single read, no double-read) ---
  if (IMAGE_EXTENSIONS.has(ext)) {
    // Images have their own size limits (token budget + compression) —
    // don't apply the text maxSizeBytes cap.
    const data = await readImageWithTokenBudget(resolvedFilePath, maxTokens);
    context.nestedMemoryAttachmentTriggers?.add(fullFilePath);

    logFileOperation({
      operation: "read",
      tool: "FileReadTool",
      filePath: fullFilePath,
      content: data.file.base64,
    });

    const metadataText = data.file.dimensions
      ? createImageMetadataText(data.file.dimensions)
      : null;

    return {
      data,
      ...(metadataText && {
        newMessages: [
          createRuntimeUserMessage({ content: metadataText, isMeta: true }),
        ],
      }),
    };
  }

  // --- PDF ---
  if (isPDFExtension(ext)) {
    if (pages) {
      const parsedRange = parsePDFPageRange(pages);
      const extractResult = await extractPDFPages(
        resolvedFilePath,
        parsedRange ?? undefined,
      );
      if (!extractResult.success) {
        throw new Error(extractResult.error.message);
      }
      logEvent("tengu_pdf_page_extraction", {
        success: true,
        pageCount: extractResult.data.file.count,
        fileSize: extractResult.data.file.originalSize,
        hasPageRange: true,
      });
      logFileOperation({
        operation: "read",
        tool: "FileReadTool",
        filePath: fullFilePath,
        content: `PDF pages ${pages}`,
      });
      const entries = await readdir(extractResult.data.file.outputDir);
      const imageFiles = entries.filter((f) => f.endsWith(".jpg")).sort();
      const imageBlocks = await Promise.all(
        imageFiles.map(async (f) => {
          const imgPath = path.join(extractResult.data.file.outputDir, f);
          const imgBuffer = await readFileAsync(imgPath);
          const resized = await maybeResizeAndDownsampleImageBuffer(
            imgBuffer,
            imgBuffer.length,
            "jpeg",
          );
          return {
            type: "image" as const,
            source: {
              type: "base64" as const,
              media_type:
                `image/${resized.mediaType}` as Base64ImageSource["media_type"],
              data: resized.buffer.toString("base64"),
            },
          };
        }),
      );
      return {
        data: extractResult.data,
        ...(imageBlocks.length > 0 && {
          newMessages: [
            createRuntimeUserMessage({ content: imageBlocks, isMeta: true }),
          ],
        }),
      };
    }

    const pageCount = await getPDFPageCount(resolvedFilePath);
    if (pageCount !== null && pageCount > PDF_AT_MENTION_INLINE_THRESHOLD) {
      throw new Error(
        `This PDF has ${pageCount} pages, which is too many to read at once. ` +
          `Use the pages parameter to read specific page ranges (e.g., pages: "1-5"). ` +
          `Maximum ${PDF_MAX_PAGES_PER_READ} pages per request.`,
      );
    }

    const fs = getFsImplementation();
    const stats = await fs.stat(resolvedFilePath);
    const shouldExtractPages =
      !isPDFSupported() || stats.size > PDF_EXTRACT_SIZE_THRESHOLD;

    if (shouldExtractPages) {
      const extractResult = await extractPDFPages(resolvedFilePath);
      if (extractResult.success) {
        logEvent("tengu_pdf_page_extraction", {
          success: true,
          pageCount: extractResult.data.file.count,
          fileSize: extractResult.data.file.originalSize,
        });
      } else {
        logEvent("tengu_pdf_page_extraction", {
          success: false,
          available: extractResult.error.reason !== "unavailable",
          fileSize: stats.size,
        });
      }
    }

    if (!isPDFSupported()) {
      throw new Error(
        "Reading full PDFs is not supported with this model. Use a newer model (Sonnet 3.5 v2 or later), " +
          `or use the pages parameter to read specific page ranges (e.g., pages: "1-5", maximum ${PDF_MAX_PAGES_PER_READ} pages per request). ` +
          "Page extraction requires poppler-utils: install with `brew install poppler` on macOS or `apt-get install poppler-utils` on Debian/Ubuntu.",
      );
    }

    const readResult = await readPDF(resolvedFilePath);
    if (!readResult.success) {
      throw new Error(readResult.error.message);
    }
    const pdfData = readResult.data;
    logFileOperation({
      operation: "read",
      tool: "FileReadTool",
      filePath: fullFilePath,
      content: pdfData.file.base64,
    });

    return {
      data: pdfData,
      newMessages: [
        createRuntimeUserMessage({
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: pdfData.file.base64,
              },
            },
          ],
          isMeta: true,
        }),
      ],
    };
  }

  // --- Text file (single async read via readFileInRange) ---
  const lineOffset = offset === 0 ? 0 : offset - 1;
  const { content, lineCount, totalLines, totalBytes, readBytes, mtimeMs } =
    await readFileInRange(
      resolvedFilePath,
      lineOffset,
      limit,
      limit === undefined ? maxSizeBytes : undefined,
      context.abortController.signal,
    );

  await validateContentTokens(
    content,
    ext,
    maxTokens,
    limit === undefined
      ? () =>
          createFileReadTokenRecovery(
            resolvedFilePath,
            ext,
            content,
            totalLines,
            totalBytes,
          )
      : undefined,
  );

  readFileState.set(fullFilePath, {
    content,
    timestamp: Math.floor(mtimeMs),
    offset,
    limit,
  });
  context.nestedMemoryAttachmentTriggers?.add(fullFilePath);

  // Snapshot before iterating — a listener that unsubscribes mid-callback
  // would splice the live array and skip the next listener.
  for (const listener of fileReadListeners.slice()) {
    listener(resolvedFilePath, content);
  }

  // Accumulate successful parent pages for the same file revision. Only full
  // coverage unlocks delivery; child reads never satisfy the parent handoff.
  if (!context.agentType) {
    await recordMainAgentReportReadPage(resolvedFilePath, { offset, lineCount, totalLines, totalBytes, mtimeMs });
  }

  const data = {
    type: "text" as const,
    file: {
      filePath: file_path,
      content,
      numLines: lineCount,
      startLine: offset,
      totalLines,
    },
  };
  if (isAutoMemFile(fullFilePath)) {
    memoryFileMtimes.set(data, mtimeMs);
  }

  logFileOperation({
    operation: "read",
    tool: "FileReadTool",
    filePath: fullFilePath,
    content,
  });

  const sessionFileType = detectSessionFileType(fullFilePath);
  const analyticsExt = getFileExtensionForAnalytics(fullFilePath);
  logEvent("tengu_session_file_read", {
    totalLines,
    readLines: lineCount,
    totalBytes,
    readBytes,
    offset,
    ...(limit !== undefined && { limit }),
    ...(analyticsExt !== undefined && { ext: analyticsExt }),
    ...(messageId !== undefined && {
      messageID:
        messageId as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
    }),
    is_session_memory: sessionFileType === "session_memory",
    is_session_transcript: sessionFileType === "session_transcript",
  });

  return { data };
}

/**
 * Reads an image file and applies token-based compression if needed.
 * Reads the file ONCE, then applies standard resize. If the result exceeds
 * the token limit, applies aggressive compression from the same buffer.
 *
 * @param filePath - Path to the image file
 * @param maxTokens - Maximum token budget for the image
 * @returns Image data with appropriate compression applied
 */
export async function readImageWithTokenBudget(
  filePath: string,
  maxTokens: number = getDefaultFileReadingLimits().maxTokens,
  maxBytes?: number,
): Promise<ImageResult> {
  // Read file ONCE — capped to maxBytes to avoid OOM on huge files
  const imageBuffer = await getFsImplementation().readFileBytes(
    filePath,
    maxBytes,
  );
  const originalSize = imageBuffer.length;

  if (originalSize === 0) {
    throw new Error(`Image file is empty: ${filePath}`);
  }

  const detectedMediaType = detectImageFormatFromBuffer(imageBuffer);
  const detectedFormat = detectedMediaType.split("/")[1] || "png";

  const finalizeImageResult = (candidate: ImageResult) =>
    enforceImageToolResultPayloadLimit(
      candidate,
      imageBuffer,
      originalSize,
      detectedFormat,
    );

  // Try standard resize
  let result: ImageResult;
  try {
    const resized = await maybeResizeAndDownsampleImageBuffer(
      imageBuffer,
      originalSize,
      detectedFormat,
    );
    result = createImageResponse(
      resized.buffer,
      resized.mediaType,
      originalSize,
      resized.dimensions,
    );
  } catch (e) {
    if (e instanceof ImageResizeError) throw e;
    logError(e);
    result = createImageResponse(imageBuffer, detectedFormat, originalSize);
  }

  // Check if it fits in vision token budget. This is intentionally based on
  // image dimensions, because the tool result is an image block rather than text.
  const estimatedTokens = estimateVisionImageTokens(result.file.dimensions);
  if (estimatedTokens !== null && estimatedTokens > maxTokens) {
    try {
      const downsampled = await downsampleImageBufferToVisionTokenBudget(
        imageBuffer,
        originalSize,
        detectedFormat,
        maxTokens,
      );
      return finalizeImageResult(createImageResponse(
        downsampled.buffer,
        downsampled.mediaType,
        originalSize,
        downsampled.dimensions,
      ));
    } catch (e) {
      logError(e);
    }

    // Compatibility fallback from the SAME buffer (no re-read)
    try {
      const compressed = await compressImageBufferWithTokenLimit(
        imageBuffer,
        maxTokens,
        detectedMediaType,
      );
      return finalizeImageResult({
        type: "image",
        file: {
          base64: compressed.base64,
          type: compressed.mediaType,
          originalSize,
        },
      });
    } catch (e) {
      logError(e);
      // Fallback: heavily compressed version from the SAME buffer
      try {
        const sharpModule = await import("sharp");
        const sharp =
          (
            sharpModule as {
              default?: typeof sharpModule;
            } & typeof sharpModule
          ).default || sharpModule;

        const fallbackBuffer = await sharp(imageBuffer)
          .resize(400, 400, {
            fit: "inside",
            withoutEnlargement: true,
          })
          .jpeg({ quality: 20 })
          .toBuffer();

        return finalizeImageResult(createImageResponse(fallbackBuffer, "jpeg", originalSize));
      } catch (error) {
        logError(error);
        return finalizeImageResult(createImageResponse(imageBuffer, detectedFormat, originalSize));
      }
    }
  }

  return finalizeImageResult(result);
}
