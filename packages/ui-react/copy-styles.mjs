import { copyFileSync } from 'node:fs'
// The stylesheet ships beside the JS so `@duplex-sdk/react/styles.css` resolves.
copyFileSync(
  new URL('./src/styles.css', import.meta.url),
  new URL('./dist/styles.css', import.meta.url),
)
