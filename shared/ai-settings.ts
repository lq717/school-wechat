export interface AiSettings {
  version: number
  enabled: boolean
  provider: 'openai-compatible' | 'ollama'
  endpoint: string
  model: string
  secretRef: string
  delayHours: number
  timeoutSeconds: number
  maxRetries: number
  template: string
}

export interface ModelConnectionResult {ok:boolean;message:string;model:string;elapsedMs:number}
