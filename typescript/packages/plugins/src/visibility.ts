import type { CommandNode, OptionNode } from '@loomcli/core';

/** A listing omits hidden members and options the command line cannot supply. */
function isVisible(member: CommandNode | OptionNode): boolean {
  return !member.hidden && !('cli' in member && !member.cli);
}

/** Completion and suggestions also leave out deprecated members. */
function offered(member: CommandNode | OptionNode): boolean {
  return isVisible(member) && member.deprecated === undefined;
}

function visible<Member extends CommandNode | OptionNode>(
  members: readonly Member[],
): readonly Member[] {
  return members.filter(isVisible);
}

export { isVisible, offered, visible };
