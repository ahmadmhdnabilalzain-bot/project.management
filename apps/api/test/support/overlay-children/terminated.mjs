// Stands for a process that is stopped from outside, as at a shutdown.
process.once('message', () => process.kill(process.pid, 'SIGTERM'));
