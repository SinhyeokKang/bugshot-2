// Content scripts run on arbitrary sites. Jira commands are privileged panel operations.
export function isJiraMessage(type: string): boolean {
  return type.startsWith("jira.") || type === "oauth.start" || type === "oauth.available";
}

export function isTrustedJiraSender(sender: chrome.runtime.MessageSender, extensionId: string): boolean {
  return sender.id === extensionId && sender.origin === `chrome-extension://${extensionId}`;
}
