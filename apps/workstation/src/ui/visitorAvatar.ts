export function visitorAvatar(name: string): string {
  const code = /^访客 (\S+)$/.exec(name)?.[1];
  return code ? Array.from(code).slice(-2).join('') : Array.from(name)[0] || '访';
}
