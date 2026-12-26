// Запуск: node server/index.ts [--open] [--dev]
import { exec } from 'node:child_process';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';

const PORT = Number(process.env.PORT) || 3000, dev = process.argv.includes('--dev');
if (!dev && !existsSync(fileURLToPath(new URL('../dist/index.html', import.meta.url)))) {
  console.error('Игра ещё не собрана. Выполни: npm run build');
  process.exit(1);
}

const server = await createApp({ dev });
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Порт ${PORT} занят. Закрой старое окно сервера или задай другой порт через PORT.` : e);
  process.exit(1);
});
server.listen(PORT, () => {
  console.log(`\n  Игра запущена${dev ? ' (режим разработки)' : ''}\n\n  На этом компьютере:   http://localhost:${PORT}`);
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) {
    if (i.family === 'IPv4' && !i.internal) console.log(`  Друзьям в той же сети: http://${i.address}:${PORT}`);
  }
  console.log('\n  Остановить: Ctrl+C\n');
  if (process.argv.includes('--open') && process.platform === 'win32') exec(`start "" http://localhost:${PORT}`);
});
