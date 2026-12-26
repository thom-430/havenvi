window.addEventListener('load', function() {
  setTimeout(function() {
    var s = document.getElementById('splash-screen');
    if(s){ s.style.opacity='0'; setTimeout(function(){s.remove();}, 500); }
  }, 1800);
});
