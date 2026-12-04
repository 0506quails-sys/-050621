import app from '../../package.json'

export const APP_IDENTIFIER = 'study-pace'
export const APP_VERSION = app.version
export const DATABASE_VERSION = 10
export const INPUT_VERSION = 1
export const BACKUP_VERSION = 10
export const PROBLEM_RECORD_VERSION = 1
export const SETTINGS_RECORD_VERSION = 1
export const SETTINGS_ID = 'default'

export const DIFFICULTIES = ['하', '중', '상'] as const
export type Difficulty = typeof DIFFICULTIES[number]

export const INITIAL_SETTINGS = {
  version: 1,
  difficulty: {
    하: { timeWeight: 1, correctProbability: 0.95, variation: 0.20 },
    중: { timeWeight: 2, correctProbability: 0.80, variation: 0.30 },
    상: { timeWeight: 4, correctProbability: 0.50, variation: 0.40 },
  },
  conditions: [
    { name: '매우 좋음', probability: 0.05, timeMultiplier: 0.90, accuracyOffset: 0.05 },
    { name: '좋음', probability: 0.20, timeMultiplier: 0.95, accuracyOffset: 0.03 },
    { name: '보통', probability: 0.50, timeMultiplier: 1.00, accuracyOffset: 0 },
    { name: '나쁨', probability: 0.20, timeMultiplier: 1.05, accuracyOffset: -0.03 },
    { name: '매우 나쁨', probability: 0.05, timeMultiplier: 1.10, accuracyOffset: -0.05 },
  ],
  personalizationPriorSize: 20,
}

export interface AppSettings {
  id: typeof SETTINGS_ID
  recordVersion: number
  initialSettings: typeof INITIAL_SETTINGS
  personalizationEnabled?: boolean
  updatedAt: string
}

// Preview engine settings are independent of the persisted v1 AppSettings schema.
export const SIMULATION_SETTINGS = {
  version: 1,
  difficulty: INITIAL_SETTINGS.difficulty,
  conditions: INITIAL_SETTINGS.conditions,
  deviationRatio: 0.5,
  maxVariationDraws: 128,
  stall: { probability: 0.05, minFraction: 0.10, maxFraction: 0.30 },
}
export type SimulationSettings = typeof SIMULATION_SETTINGS

export const PERSONALIZATION_POLICY = {
  version: 1,
  accuracyPrior: 20,
  timePrior: 10,
  minimumSeparatedSamples: 30,
  ridge: 5,
  minTimeFactor: 0.5,
  maxTimeFactor: 2,
}

export const TIME_RECOMMENDATION_POLICY = {
  version: 1,
  minimumSamples: 3,
  maximumSamples: 20,
  roundUpSeconds: 30,
  minimumSeconds: 30,
  weights: { 하: 1, 중: 2, 상: 4 },
}
