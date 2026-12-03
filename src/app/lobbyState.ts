import { effect, signal } from '@preact/signals';

const KEY = 'kilnmate.lobby.v1';
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
})();

export const lobbyTc = signal<string>(saved.tc ?? '5+0');
export const lobbyRated = signal<boolean>(saved.rated ?? true);
export const lobbyBot = signal<string>(saved.bot ?? 'slate');
export const lobbyColor = signal<'w' | 'b' | 'random'>(saved.color ?? 'random');
export const lobbyBotTc = signal<string>(saved.botTc ?? 'none');

effect(() => {
  localStorage.setItem(
    KEY,
    JSON.stringify({ tc: lobbyTc.value, rated: lobbyRated.value, bot: lobbyBot.value, color: lobbyColor.value, botTc: lobbyBotTc.value }),
  );
});
