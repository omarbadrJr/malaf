(function () {
  try {
    var saved =
      window.localStorage.getItem('vite-file-theme') ||
      window.localStorage.getItem('vitefile-theme') ||
      window.localStorage.getItem('filebop-theme');
    if (saved === 'light' || saved === 'dark') {
      document.documentElement.setAttribute('data-theme', saved);
    }
    var isDark =
      saved === 'dark' ||
      (saved !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var iconLink = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
    if (iconLink) {
      iconLink.setAttribute('href', isDark ? '/favicon-dark.svg?v=5' : '/favicon.svg?v=5');
    }
  } catch (e) {
    // Ignore storage access errors in restricted contexts
  }
})();
