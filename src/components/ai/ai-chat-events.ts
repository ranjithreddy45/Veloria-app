// The window event that opens the Veloria AI Assistant.
//
// The assistant's panel is loaded on its own (it is large, see
// ai-chat-wrapper.tsx), so anything else that wants to open it sends this
// event instead of importing the panel. On a phone the header's profile menu
// does: the floating button is not shown there, because it sat on top of the
// right edge of whatever page was open.
export const OPEN_AI_CHAT_EVENT = "veloria-ai:open";
