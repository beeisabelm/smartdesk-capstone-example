// Tests run against the Nimbus profile regardless of the developer's .env (imported first: ESM evaluates imports in order).
process.env.SMARTDESK_PROFILE = "nimbus";
delete process.env.KB_DIR; delete process.env.TICKET_CATEGORIES; delete process.env.TICKETS_FILE;
