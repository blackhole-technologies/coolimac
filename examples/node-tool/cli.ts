// A small Node command-line tool. It greets, and reports what it could reach from inside the seal.
import { readdirSync } from 'node:fs';

const name = process.argv[2] ?? 'world';
if (name === '--help') {
  console.log('Usage: greet [name]');
} else {
  let users = 'ALLOWED';
  try { readdirSync('/Users'); } catch { users = 'refused'; }
  console.log(`Hello, ${name}, from the Node tool. list /Users: ${users}`);
}
