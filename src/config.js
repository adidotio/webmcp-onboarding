import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Load environment variables from .env
dotenv.config({ path: path.join(rootDir, '.env') });

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  thinkingBudget: process.env.THINKING_BUDGET !== undefined ? parseInt(process.env.THINKING_BUDGET, 10) : 0,
  headless: process.env.HEADLESS !== 'false',
  scanTimeoutMs: parseInt(process.env.SCAN_TIMEOUT_MS || '30000', 10),
  rootDir,
  dataDir: path.join(rootDir, 'data'),
  scansDir: path.join(rootDir, 'data', 'scans'),
  hasValidApiKey() {
    return Boolean(
      this.geminiApiKey && 
      this.geminiApiKey !== 'your_gemini_api_key_here' && 
      this.geminiApiKey.trim().length > 10
    );
  }
};
