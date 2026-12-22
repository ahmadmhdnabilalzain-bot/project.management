// Stands for a parser that never returns.
process.on('message', () => {
  for (;;);
});
