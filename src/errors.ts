/** Erros com mensagens em português, sem dados pessoais nem credenciais. */

export class SigaaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SigaaError";
  }
}

/** A página não tem o formato esperado: o layout do SIGAA provavelmente mudou. */
export class ParseError extends SigaaError {
  constructor(message: string) {
    super(`${message} O layout do SIGAA pode ter mudado; abra uma issue com o nome da página.`);
    this.name = "ParseError";
  }
}

/** Login recusado ou travado pela proteção do conector. Não deve ser repetido automaticamente. */
export class LoginBlockedError extends SigaaError {
  constructor(message: string) {
    super(message);
    this.name = "LoginBlockedError";
  }
}

/** A sessão expirou no meio de uma navegação. */
export class SessionExpiredError extends SigaaError {
  constructor() {
    super("A sessão do SIGAA expirou.");
    this.name = "SessionExpiredError";
  }
}

/** O SIGAA respondeu com erro HTTP (4xx/5xx). */
export class HttpStatusError extends SigaaError {
  constructor(readonly status: number) {
    super(`O SIGAA respondeu com erro HTTP ${status}. Tente de novo mais tarde.`);
    this.name = "HttpStatusError";
  }
}
