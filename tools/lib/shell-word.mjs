// Quote a literal argument in a command printed for reuse.
export const shellWord = word => "'" + word.replaceAll("'", "'\\''") + "'";
