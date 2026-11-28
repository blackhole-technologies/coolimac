// The two switches of the code reader, as the page reads and changes them.
import { ctx } from '../context.ts';
import { holdsUnexpected, setHoldsUnexpected } from '../guard.ts';
import { claudePath } from './ai.ts';
import { aiReads, setAiReads } from './index.ts';
import { memoryFor } from './memory.ts';

export interface ReaderSettings {
  /** An AI reads as well as the rules, and works out another way when a repository does not start. */
  ai: boolean;
  /** Whether Claude is on this Mac at all. */
  claude: boolean;
  /** Names the reading did not expect are held back while a program runs. */
  hold: boolean;
  /** How many units of code have been read and are remembered by their exact bytes. */
  remembered: number;
}

export function readerSettings(teamId: number): ReaderSettings {
  const dataDir = ctx().dataDir;
  return { ai: aiReads(dataDir, teamId), claude: claudePath() !== null, hold: holdsUnexpected(teamId), remembered: memoryFor(dataDir).count() };
}
export function setReaderSettings(teamId: number, body: Record<string, unknown>): ReaderSettings {
  if (typeof body.ai === 'boolean') setAiReads(ctx().dataDir, teamId, body.ai);
  if (typeof body.hold === 'boolean') setHoldsUnexpected(teamId, body.hold);
  return readerSettings(teamId);
}
