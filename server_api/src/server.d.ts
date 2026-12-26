declare namespace Express {
  // Workflow sessions may carry only an id. Passport can hydrate the full user.
  interface User extends Partial<YpUserData> {
    id: number;
    DestinationSSN?: string;
  }
}

declare module 'iso-639-1';
declare module 'newrelic';

type YpChatBotMemoryStageTypes = PsMemoryStageTypes | "chatbot-conversation";

interface PsChatBotMemoryData extends PsBaseMemoryData {
  stages: Record<any, any>;
  chatLog?: YpSimpleChatLog[];
  problemStatement?: PsProblemStatement;
  currentStage: YpChatBotMemoryStageTypes;
  groupId?: number;
  communityId?: number;
  domainId?: number;
  totalCost?: number;
  customInstructions?: object,
  subProblems?: IEngineSubProblem[],
  currentStageData?: undefined;
}


declare module "passport-sso" {
  import type { Request, Response } from "express";
  type LoginProvider = import("./httpTypes.js").LoginProvider;

  type SsoAction = (
    strategy: string,
    options: Record<string, unknown>,
    request: Request,
    response: Response,
    callback: (error: (Error & { url?: string }) | "customError" | null, user?: Express.User) => void,
  ) => void;
  const sso: {
    init(
      hosts: string[] | undefined,
      providers: LoginProvider[] | undefined,
      callbacks: {
        authorize: (...args: never[]) => unknown;
        login: (...args: never[]) => unknown;
      },
    ): void;
    authenticate: SsoAction;
    logout: SsoAction;
  };
  export = sso;
}
