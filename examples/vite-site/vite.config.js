// The same shape of settings many real Vite projects ship: a source folder, "listen on every address", and
// "open the browser when started". It is here because a real repository with these settings failed to start.
export default {
    root: 'src/',
    publicDir: '../static/',
    base: './',
    server: { host: true, open: !('SANDBOX_URL' in process.env) },
    build: { outDir: '../dist', emptyOutDir: true },
}
