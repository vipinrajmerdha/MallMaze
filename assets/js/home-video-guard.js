(function () {
  if (!document.body?.classList.contains('mm-homepage')) return;

  function keepOneHomepageVideo() {
    const videos = Array.from(document.querySelectorAll('body.mm-homepage video'));
    const heroVideo = document.getElementById('mm-home-hero-video') || videos[0];
    videos.forEach((video) => {
      if (video === heroVideo) return;
      try {
        video.pause();
        video.removeAttribute('src');
        video.querySelectorAll('source').forEach((source) => source.remove());
        video.load();
      } catch { }
      video.remove();
    });
  }

  keepOneHomepageVideo();
  const observer = new MutationObserver((records) => {
    const addedVideo = records.some((record) => Array.from(record.addedNodes).some((node) => (
      node.nodeType === Node.ELEMENT_NODE && (node.matches('video') || node.querySelector('video'))
    )));
    if (addedVideo) keepOneHomepageVideo();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
})();
