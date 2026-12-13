export const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ROUTES: [RegExp, string[]][] = [
  [/^auth\/(signup|login|logout)$/, ["POST"]], [/^auth\/password\/(forgot|reset)$/, ["POST"]], [/^auth\/(me|sessions)$/, ["GET"]], [new RegExp(`^auth/sessions/${UUID}$`), ["DELETE"]],
  [/^documents$/, ["GET"]], [/^documents\/bulk-(delete|collection)$/, ["POST"]],
  [/^account\/security$/, ["GET"]], [/^account\/(password|sessions\/revoke-others|2fa\/(begin|confirm|disable)|delete)$/, ["POST"]], [/^account\/(activity|export)$/, ["GET"]], [/^documents\/upload-intent$/, ["POST"]], [new RegExp(`^documents/${UUID}/versions/${UUID}/finalize$`), ["POST"]],
  [new RegExp(`^documents/${UUID}$`), ["GET", "PATCH", "DELETE"]], [new RegExp(`^documents/${UUID}/source-url$`), ["GET"]], [new RegExp(`^documents/${UUID}/versions/${UUID}/pages/\\d{1,5}$`), ["GET"]],
  [new RegExp(`^documents/${UUID}/retry$`), ["POST"]], [new RegExp(`^conversations/${UUID}/export$`), ["GET"]],
  [/^search$/, ["GET"]], [/^collections$/, ["GET", "POST"]], [new RegExp(`^collections/${UUID}$`), ["PATCH", "DELETE"]],
  [new RegExp(`^documents/${UUID}/summary$`), ["GET", "POST"]],
  [/^conversations$/, ["GET", "POST"]], [new RegExp(`^conversations/${UUID}$`), ["GET", "PATCH", "DELETE"]], [new RegExp(`^conversations/${UUID}/ticket$`), ["POST"]],
  [new RegExp(`^messages/${UUID}/feedback$`), ["POST"]], [/^usage$/, ["GET"]],
];

export function matchRoute(path: string, method: string): boolean {
  return ROUTES.some(([re, m]) => re.test(path) && m.includes(method));
}
