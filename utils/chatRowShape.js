/**
 * What a chat message is drawn as, for the list's recycling pools. One name per
 * branch of `renderMessage` (screens/TurtleScreen), tested in the same order,
 * so a row that is reused already has the right views in it.
 */
export function chatRowShape(message) {
  if (message?.type === 'apiProposal' && message.proposal) return 'proposal';
  if (message?.type === 'stats' && message.stats) return 'stats';
  if (message?.type === 'focusLog' && message.focusLine) return 'focus';
  return message?.sender === 'user' ? 'mine' : 'reply';
}
