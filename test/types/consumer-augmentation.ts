// Simulates an application that augments Express/session types WITHOUT fighting Extruct's declarations.
import "express-session";

export interface AppUser {
  id: string;
  role: "admin" | "member";
}

declare module "express-session" {
  interface SessionData {
    user?: AppUser; // would have clashed with a library-owned `user?: unknown`
    cartId?: string;
  }
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface User extends AppUser {}
  }
}
