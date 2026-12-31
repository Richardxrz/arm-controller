// The shell owns the retry button even when the app graph cannot load.
void import('../src/main.tsx').catch(() => {
  window.dispatchEvent(new Event('relay:startup-error'))
})
