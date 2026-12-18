import { sync } from './commands/sync'

const [, , command, ...rest] = process.argv

async function main(): Promise<void> {
  if (command === 'sync') {
    console.log(await sync({ dryRun: rest.includes('--dry-run') }))
    return
  }
  console.error('usage: sync [--dry-run]')
  process.exit(1)
}

void main()
