import { expect, test } from 'bun:test'
import { AgentTool } from './AgentTool.js'
import { WorkflowBrowserTool } from '../WorkflowBrowserTool/WorkflowBrowserTool.js'
import { resolveAgentTools } from './agentToolUtils.js'
import { getWorkflowPhaseDisallowedTools } from '../../server/services/workflowToolPolicy.js'
import { developmentWorkerToolAllowed } from '../../server/services/developmentToolExecutionPolicy.js'
import type { WorkflowSessionState } from '../../server/services/workflowTypes.js'

test('declared local browser survives async Coder/QA/Debug filtering, never Reviewer or an old snapshot', () => {
  expect(AgentTool.name).toBe('Agent')
  for (const declared of [true, false]) {
    const state = { mode: 'workflow', activePhaseId: 'delegate-implement', templateIdentity: { id: 'efficient-constrained-dev-debug-workflow-v5' },
      templateSnapshot: { phases: [{ id: 'delegate-implement', toolPolicy: { allowedTools: declared ? ['Read', 'WorkflowBrowser'] : ['Read'] } }] } } as WorkflowSessionState
    for (const role of ['coder', 'qa', 'debug', 'reviewer'] as const) {
      const tools = [WorkflowBrowserTool].filter(tool => !getWorkflowPhaseDisallowedTools(state).includes(tool.name)
        && developmentWorkerToolAllowed(tool.name, role, state))
      const resolved = resolveAgentTools({ source: 'built-in', tools: ['*'] } as never, tools, true, false, {})
      expect(resolved.resolvedTools.map(tool => tool.name)).toEqual(declared && role !== 'reviewer' ? ['WorkflowBrowser'] : [])
    }
  }
})
