// "Write code and run it" in the languages this Mac has no tool for: compiler's Docker-only languages.
//
// The owner's compiler project builds a Docker image per family of languages (`compiler-php`, `compiler-jvm`,
// `compiler-poly`, ...) and runs each language in it with a command of its own (compiler: server/exec/runners.ts).
// Coolimac uses those same images and commands when the images are on this Mac. It builds and downloads none: a
// language whose image is not here is not offered. Docker was allowed for these by the owner on 28 November 2026.
//
// The code is handed to the container read-only, the container has no network, and it is removed when the run ends.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export interface DockerLanguage { id: string; name: string; image: string; file: string; setup: string | null; run: string; sample: string }

export const DOCKER_LANGUAGES: DockerLanguage[] = [
  { id: 'php', name: 'PHP', image: 'php', file: 'main.php', setup: null, run: 'php main.php', sample: '<?php\necho "Hello from PHP\\n";' },
  { id: 'java', name: 'Java', image: 'jvm', file: 'Main.java', setup: 'javac -d /tmp/out Main.java', run: 'java -cp /tmp/out Main', sample: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from Java");\n    }\n}' },
  { id: 'kotlin', name: 'Kotlin', image: 'jvm', file: 'main.kt', setup: "kotlinc main.kt -include-runtime -d /tmp/main.jar 2>&1 | grep -v '^warning'; test -f /tmp/main.jar", run: 'java -jar /tmp/main.jar', sample: 'fun main() {\n    println("Hello from Kotlin")\n}' },
  { id: 'groovy', name: 'Groovy', image: 'jvm', file: 'main.groovy', setup: null, run: 'groovy main.groovy', sample: 'println "Hello from Groovy"' },
  { id: 'csharp', name: 'C#', image: 'dotnet', file: 'main.cs', setup: "cp main.cs /opt/cs/ && cd /opt/cs && dotnet build -c Release -o /tmp/out --nologo -v q -clp:NoSummary 2>&1 | grep -v 'warning' ; test -f /tmp/out/cs.dll", run: 'dotnet /tmp/out/cs.dll', sample: 'using System;\n\nclass Program {\n    static void Main() {\n        Console.WriteLine("Hello from C#");\n    }\n}' },
  { id: 'lua', name: 'Lua', image: 'poly', file: 'main.lua', setup: null, run: 'lua5.4 main.lua', sample: 'print("Hello from Lua")' },
  { id: 'haskell', name: 'Haskell', image: 'poly', file: 'main.hs', setup: 'ghc -v0 -O0 -outputdir /tmp/hs -o /tmp/main main.hs', run: '/tmp/main', sample: 'main :: IO ()\nmain = putStrLn "Hello from Haskell"' },
  { id: 'r', name: 'R', image: 'poly', file: 'main.R', setup: null, run: 'Rscript main.R', sample: 'cat("Hello from R\\n")' },
  { id: 'pascal', name: 'Pascal', image: 'poly', file: 'main.pas', setup: 'fpc -v0 -o/tmp/main main.pas >/tmp/fpc.log 2>&1 || (cat /tmp/fpc.log; exit 1)', run: '/tmp/main', sample: "program Hello;\nbegin\n  writeln('Hello from Pascal');\nend." },
  { id: 'prolog', name: 'Prolog', image: 'poly', file: 'main.pl', setup: null, run: 'swipl -q main.pl', sample: ":- initialization(main).\nmain :- write('Hello from Prolog'), nl, halt." },
  { id: 'commonlisp', name: 'Common Lisp', image: 'poly', file: 'main.lisp', setup: null, run: 'sbcl --script main.lisp', sample: '(format t "Hello from Common Lisp~%")' },
  { id: 'scheme', name: 'Scheme', image: 'poly', file: 'main.scm', setup: null, run: 'guile --no-auto-compile main.scm', sample: '(display "Hello from Scheme")\n(newline)' },
  { id: 'racket', name: 'Racket', image: 'poly', file: 'main.rkt', setup: null, run: 'racket main.rkt', sample: '#lang racket\n(displayln "Hello from Racket")' },
  { id: 'ocaml', name: 'OCaml', image: 'poly', file: 'main.ml', setup: null, run: 'ocaml main.ml', sample: 'print_endline "Hello from OCaml"' },
  { id: 'erlang', name: 'Erlang', image: 'poly', file: 'main.erl', setup: "(grep -q '^-module' main.erl && sed '/^-module/d; /^-export/d' main.erl || cat main.erl) > /tmp/body.erl && (echo '#!/usr/bin/env escript'; echo '%%! -noshell'; cat /tmp/body.erl) > /tmp/main.escript", run: 'escript /tmp/main.escript', sample: 'main(_) ->\n    io:format("Hello from Erlang~n").' },
  { id: 'd', name: 'D', image: 'poly', file: 'main.d', setup: 'ldc2 -of=/tmp/main main.d', run: '/tmp/main', sample: 'import std.stdio;\n\nvoid main() {\n    writeln("Hello from D");\n}' },
  { id: 'zig', name: 'Zig', image: 'poly', file: 'main.zig', setup: 'zig build-exe -O ReleaseSafe main.zig -femit-bin=/tmp/main', run: '/tmp/main', sample: 'const std = @import("std");\n\npub fn main() void {\n    std.debug.print("Hello from Zig\\n", .{});\n}' },
  { id: 'tcl', name: 'Tcl', image: 'poly', file: 'main.tcl', setup: null, run: 'tclsh main.tcl', sample: 'puts "Hello from Tcl"' },
  { id: 'raku', name: 'Raku', image: 'poly', file: 'main.raku', setup: null, run: 'raku main.raku', sample: 'say "Hello from Raku";' },
  { id: 'cobol', name: 'COBOL', image: 'poly', file: 'main.cob', setup: 'cobc -x -free -o /tmp/main main.cob 2>&1 || cobc -x -o /tmp/main main.cob', run: '/tmp/main', sample: 'IDENTIFICATION DIVISION.\nPROGRAM-ID. HELLO.\nPROCEDURE DIVISION.\n    DISPLAY "Hello from COBOL".\n    STOP RUN.' },
  { id: 'fortran', name: 'Fortran', image: 'gcc', file: 'main.f90', setup: 'gfortran -ffree-form -o /tmp/main main.f90', run: '/tmp/main', sample: 'program hello\n  print *, "Hello from Fortran"\nend program hello' },
  { id: 'julia', name: 'Julia', image: 'julia', file: 'main.jl', setup: null, run: 'julia main.jl', sample: 'println("Hello from Julia")' },
  { id: 'dart', name: 'Dart', image: 'dart', file: 'main.dart', setup: null, run: 'dart run main.dart', sample: "void main() {\n  print('Hello from Dart');\n}" },
  { id: 'crystal', name: 'Crystal', image: 'crystal', file: 'main.cr', setup: null, run: 'crystal run main.cr', sample: 'puts "Hello from Crystal"' },
  { id: 'powershell', name: 'PowerShell', image: 'powershell', file: 'main.ps1', setup: null, run: 'pwsh -NoLogo -NoProfile -File main.ps1', sample: 'Write-Output "Hello from PowerShell"' },
  { id: 'python2', name: 'Python 2', image: 'python2', file: 'main.py', setup: null, run: 'python2 main.py', sample: 'print "Hello from Python 2"' },
];

const PATH = `${process.env.PATH ?? ''}:/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin`;
let seen: { at: number; images: Set<string> } | null = null;
/** compiler's images that are on this Mac (asked of Docker at most once a minute). Empty when Docker is not running. */
export function compilerImages(): Set<string> {
  if (seen && Date.now() - seen.at < 60_000) return seen.images;
  const r = spawnSync('docker', ['images', '--format', '{{.Repository}}:{{.Tag}}'], { encoding: 'utf8', timeout: 15000, env: { ...process.env, PATH } });
  const images = new Set(r.status === 0 ? r.stdout.split('\n').filter((l) => /^compiler-[a-z0-9]+:latest$/.test(l)).map((l) => l.slice('compiler-'.length, -':latest'.length)) : []);
  seen = { at: Date.now(), images };
  return images;
}
/** The Docker languages that can be run now: those whose image is here. COOLIMAC_DOCKER_LANGUAGES=0 turns them off. */
export function dockerLanguages(): DockerLanguage[] {
  if (process.env.COOLIMAC_DOCKER_LANGUAGES === '0') return [];
  const here = compilerImages();
  return DOCKER_LANGUAGES.filter((l) => here.has(l.image));
}
/** The `docker run` arguments for one run of a language over a folder of code. */
export function dockerRunArgs(lang: DockerLanguage, src: string, name: string, memoryMb: number): string[] {
  return ['run', '--rm', '--name', name, '--label', 'coolimac=code', '--network', 'none', '--memory', `${memoryMb}m`, '--cpus', '2', '--pids-limit', '512',
    // The code is handed over read-only and copied into the image's own working folder, which keeps what the
    // image put there (its package caches) and lets the language's tools write beside the code.
    '--entrypoint', 'sh', '-v', `${src}:/code:ro`, '-w', '/root', `compiler-${lang.image}:latest`, '-c', `cp -R /code/. /root/ && ${lang.setup ? `{ ${lang.setup}; } && ${lang.run}` : lang.run}`];
}
/** Runs the code in `src` once in the language's container, with a time limit, and gives what it printed. */
export function runInDocker(lang: DockerLanguage, src: string, seconds: number, memoryMb: number): Promise<{ output: string; code: number | null; stopped: string | null }> {
  return new Promise((done) => {
    const name = `coolimac-code-${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const child = spawn('docker', dockerRunArgs(lang, src, name, Math.min(memoryMb, 2048)), { env: { ...process.env, PATH }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; let stopped: string | null = null;
    const take = (b: Buffer): void => { output = (output + b.toString('utf8')).slice(-200_000); };
    child.stdout.on('data', take); child.stderr.on('data', take);
    const timer = setTimeout(() => { stopped = `It was stopped: it ran longer than ${Math.round(seconds / 60)} minutes, the most one run may take.`; spawnSync('docker', ['rm', '-f', name], { env: { ...process.env, PATH }, timeout: 30000 }); }, seconds * 1000);
    child.on('error', (e) => { clearTimeout(timer); done({ output: `Docker could not be started: ${e.message}`, code: null, stopped: null }); });
    child.on('exit', (code) => { clearTimeout(timer); done({ output, code: stopped ? null : code, stopped }); });
  });
}
