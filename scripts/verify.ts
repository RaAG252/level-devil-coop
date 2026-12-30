/** `npm run verify`: lanza a la vez las tres baterías de pruebas y falla si falla alguna. */
import { spawn } from 'node:child_process';

const suites = ['verify-engine', 'verify-levels', 'verify-net'];

const results = await Promise.all(
  suites.map(
    (name) =>
      new Promise<boolean>((done) => {
        const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', `scripts/${name}.ts`]);
        let output = '';
        child.stdout.on('data', (d: Buffer) => (output += d.toString()));
        child.stderr.on('data', (d: Buffer) => (output += d.toString()));
        child.on('close', (code) => {
          console.log(`── ${name}${code === 0 ? '' : ' ✗ FALLA'}\n${output.trimEnd()}`);
          done(code === 0);
        });
      })
  )
);
if (results.includes(false)) process.exit(1);
console.log('\nTODO OK');
