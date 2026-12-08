import { expect, test } from 'bun:test'
import * as options from './modelOptions'

test('propose Sonnet 5.5 avec son libellé et son tarif', () => {
  expect(options.PROVIDER_MODELS.claude).toContain('sonnet-5.5')
  expect(options.modelLabel('sonnet-5.5')).toBe('Sonnet 5.5')
  expect(options.formatModelPrice('sonnet-5.5')).toBe('2 / 10 $')
})

test('propose GPT-6.1 Sol avec son libellé et son tarif', () => {
  expect(options.PROVIDER_MODELS.codex).toContain('gpt-6.1-sol')
  expect(options.PROVIDER_MODELS.codex).not.toContain('gpt-6-sol')
  expect(options.modelLabel('gpt-6.1-sol')).toBe('GPT-6.1 Sol')
  expect(options.formatModelPrice('gpt-6.1-sol')).toBe('2 / 10 $')
})

test('exprime le coût absolu et relatif des modèles à partir des tarifs API', () => {
  expect(options.modelCostTicks('gpt-5.6-luna')).toBe(1)
  expect(options.modelCostTicks('fable-5')).toBe(20)
  expect(options.modelCostTone('gpt-5.6-luna')).toBe('ok')
  expect(options.modelCostTone('opus')).toBe('danger')
  expect(options.relativeCostLabel('gpt-5.6-luna', 'gpt-5.6-sol')).toBe('÷25')
  expect(options.relativeCostLabel('gpt-5.6-sol', 'gpt-5.6-luna')).toBe('×25')
  expect(options.formatModelPrice('gpt-5.6-luna')).toBe('0,20 / 1,20 $')
})

test('demande une confirmation avant de lancer les modèles les plus coûteux', () => {
  expect(['fable-5.2', 'fable-5.1', 'fable-5', 'gpt-6-astra'].every(options.requiresLaunchConfirmation)).toBe(true)
  expect(['opus', 'sonnet', 'gpt-5.6-sol', 'grok-4.6', 'go41'].some(options.requiresLaunchConfirmation)).toBe(false)
})

test('propose Haiku 5.5 à la place de Haiku 4.5', () => {
  expect(options.PROVIDER_MODELS.claude).toContain('haiku-5.5')
  expect(options.PROVIDER_MODELS.claude).not.toContain('haiku')
  expect(options.modelLabel('haiku-5.5')).toBe('Haiku 5.5')
  expect(options.formatModelPrice('haiku-5.5')).toBe('0,10 / 0,50 $')
})

test('affiche les identifiants complets d’Anthropic sous leur nom court', () => {
  expect(options.modelLabel('claude-sonnet-5-5')).toBe('Sonnet 5.5')
  expect(options.modelLabel('claude-opus-5-5')).toBe('Opus 5.5')
  expect(options.modelLabel('claude-fable-5-2')).toBe('Fable 5.2')
  expect(options.modelLabel('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
  expect(options.modelLabel('claude-opus-5')).toBe('Opus 5')
  expect(options.modelLabel('claude-inconnu-9')).toBe('claude-inconnu-9')
})
