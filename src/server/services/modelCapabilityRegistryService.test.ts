import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_MODEL_CAPABILITIES,
  capabilityFromProviderMetadata,
  evaluateModelCapabilityRequirements,
  getModelCapability,
  listRegisteredModelCapabilities,
  resolveModelCapability,
} from './modelCapabilityRegistryService.js'
import { spyOn } from 'bun:test'
import { ProviderService } from './providerService.js'
import { withFetchPreconnect } from '../__tests__/fixtureAssertions.js'

describe('modelCapabilityRegistryService', () => {
  test('returns registered capabilities for a known vision-capable model', () => {
    const capability = getModelCapability({ provider: 'official', modelId: 'claude-sonnet-4-6' })

    expect(capability.source).toBe('registry')
    expect(capability.capabilities.imageInput).toBe(true)
    expect(capability.imageInputKnown).toBe(true)
    expect(capability.capabilities.textInput).toBe(true)
  })

  test('falls back conservatively for unknown models', () => {
    const capability = getModelCapability({ provider: 'custom-provider', modelId: 'unknown-model' })

    expect(capability.source).toBe('unknown')
    expect(capability.capabilities).toEqual(DEFAULT_MODEL_CAPABILITIES)
    expect(capability.capabilities.imageInput).toBe(false)
    expect(capability.imageInputKnown).toBe(false)
  })


  test('derives image input support from provider model metadata', () => {
    const capability = capabilityFromProviderMetadata({
      id: 'vendor-vision-model',
      display_name: 'Vendor Vision Model',
      input_modalities: ['text', 'image'],
      capabilities: {
        tool_calling: true,
        structured_output: true,
      },
      context_length: 128000,
    })

    expect(capability?.displayName).toBe('Vendor Vision Model')
    expect(capability?.capabilities.imageInput).toBe(true)
    expect(capability?.imageInputKnown).toBe(true)
    expect(capability?.capabilities.pdfInput).toBe(true)
    expect(capability?.capabilities.structuredOutput).toBe(true)
    expect(capability?.limits?.maxContextTokens).toBe(128000)
  })

  test('ignores provider metadata that has no capability signal', () => {
    const capability = capabilityFromProviderMetadata({
      id: 'plain-model',
      object: 'model',
      created: 123,
    })

    expect(capability).toBeNull()
  })

  test('distinguishes known text models and explicit metadata denial from missing image evidence', () => {
    expect(getModelCapability({ provider: 'deepseek', modelId: 'deepseek-chat' })).toMatchObject({ imageInputKnown: true, capabilities: { imageInput: false } })
    expect(capabilityFromProviderMetadata({ capabilities: { tools: true, json: true } })).toMatchObject({ imageInputKnown: false, capabilities: { imageInput: false } })
    expect(capabilityFromProviderMetadata({ capabilities: { imageInput: false, tools: true } })).toMatchObject({ imageInputKnown: true, capabilities: { imageInput: false } })
    expect(capabilityFromProviderMetadata({ input_modalities: ['text'], capabilities: { tools: true } })).toMatchObject({ imageInputKnown: true, capabilities: { imageInput: false } })
    expect(capabilityFromProviderMetadata({ input_modalities: ['text'] })).toMatchObject({ imageInputKnown: true, capabilities: { imageInput: false } })
    expect(listRegisteredModelCapabilities().every(capability => capability.imageInputKnown === true)).toBe(true)
  })

  test('runtime provider lookup and its cache preserve image evidence without converting missing signals to denial', async () => {
    const providerId = 'image-evidence-runtime-fixture'
    const providers = spyOn(ProviderService.prototype, 'listProviders').mockResolvedValue({
      activeId: providerId,
      providers: [{ id: providerId, baseUrl: 'https://provider.example', apiFormat: 'openai_chat', apiKey: 'fixture' }],
    } as never)
    const previous = globalThis.fetch
    let calls = 0
    globalThis.fetch = withFetchPreconnect(async input => {
      calls++
      const id = new URL(String(input)).pathname.split('/').at(-1)!
      return Response.json({ id, capabilities: id === 'explicit-text-model' ? { imageInput: false, tools: true } : { tools: true, json: true } })
    })
    try {
      const explicit = await resolveModelCapability({ modelId: 'explicit-text-model' })
      expect(explicit).toMatchObject({ source: 'provider-metadata', imageInputKnown: true, capabilities: { imageInput: false } })
      const unknown = await resolveModelCapability({ modelId: 'tools-only-model' })
      expect(unknown).toMatchObject({ source: 'provider-metadata', imageInputKnown: false, capabilities: { imageInput: false } })
      expect(await resolveModelCapability({ modelId: 'explicit-text-model' })).toEqual(explicit)
      expect(calls).toBe(2)
    } finally {
      providers.mockRestore()
      globalThis.fetch = previous
    }
  })

  test('blocks unmet required capabilities before workflow start', () => {
    const capability = getModelCapability({ provider: 'custom-provider', modelId: 'unknown-model' })
    const result = evaluateModelCapabilityRequirements(capability, {
      required: { imageInput: true, toolCalling: true },
    })

    expect(result.ok).toBe(false)
    expect(result.blockers.map((blocker) => blocker.capability)).toContain('imageInput')
  })

  test('warns but does not block unmet optional capabilities', () => {
    const capability = getModelCapability({ provider: 'custom-provider', modelId: 'unknown-model' })
    const result = evaluateModelCapabilityRequirements(capability, {
      optional: { imageInput: true },
    })

    expect(result.ok).toBe(true)
    expect(result.blockers).toEqual([])
    expect(result.warnings.map((warning) => warning.capability)).toContain('imageInput')
  })
})
