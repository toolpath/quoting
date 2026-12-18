import './env'
import { createQuotingServer } from './app'
import { optionsFromEnv } from './options'

// Dev entry: @hono/vite-dev-server loads this default export and calls its fetch().
export default createQuotingServer(optionsFromEnv())
