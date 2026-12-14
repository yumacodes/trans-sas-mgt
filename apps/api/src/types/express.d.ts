import type { AppAccount } from '@prisma/client';
import type { AuthContext } from '../middleware/auth';

declare global {
  namespace Express {
    interface Request {
      /** Set by `authenticate`; present on every protected route. */
      auth?: AuthContext;
      /** Set by the client app's session check (/api/v1/app); never with `auth`. */
      appAccount?: AppAccount;
      appSessionId?: string;
    }
  }
}

export {};
