import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODEL_RUNTIME } from '@/services/model-import'

/** The versions shown on the upload page are the platform's real pins. */
describe('MODEL_RUNTIME', () => {
  const pins = (file: string) =>
    Object.fromEntries(
      readFileSync(resolve(__dirname, file), 'utf8')
        .split('\n')
        .map(l => /^([A-Za-z0-9_.-]+)==(\S+)/.exec(l.trim()))
        .filter((m): m is RegExpExecArray => m !== null)
        .map(m => [m[1]!.toLowerCase(), m[2]!]),
    )

  it.each([
    '../../../../images/trainer/requirements.txt',
    '../../../serving/requirements.txt',
  ])('matches %s', file => {
    const p = pins(file)
    expect(p['scikit-learn']).toBe(MODEL_RUNTIME['scikit-learn'])
    expect(p.xgboost).toBe(MODEL_RUNTIME.xgboost)
    expect(p.lightgbm).toBe(MODEL_RUNTIME.lightgbm)
    expect(p.numpy).toBe(MODEL_RUNTIME.numpy)
    expect(p.pandas).toBe(MODEL_RUNTIME.pandas)
  })
})
