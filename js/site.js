(function(){
  var P=window.PHOTOS; if(!P)return;
  var flat=[]; P.groups.forEach(function(g){g.photos.forEach(function(p){p.group=g.title;flat.push(p);});});

  // ---- full gallery, grouped by room
  var tour=document.createElement('div'); tour.id='tour'; tour.setAttribute('role','dialog'); tour.setAttribute('aria-modal','true'); tour.setAttribute('aria-label','All photos of '+P.name);
  var h='<div class="tbar"><div class="wrap"><span class="label">'+P.name+' · '+flat.length+' photos</span><button class="x" type="button">Close ✕</button></div>'+
        '<div class="wrap"><nav class="chips" aria-label="Rooms">'+P.groups.map(function(g){return '<a href="#t-'+g.id+'">'+g.title+'</a>';}).join('')+'</nav></div></div><div class="wrap">';
  var n=0;
  P.groups.forEach(function(g){
    h+='<section id="t-'+g.id+'"><h3>'+g.title+'</h3><div class="grid">';
    g.photos.forEach(function(p){h+='<button type="button" class="'+(p.shape||'')+'" data-i="'+(n++)+'" aria-label="Open photo: '+p.alt+'"><img src="'+p.src+'" alt="'+p.alt+'" loading="lazy"></button>';});
    h+='</div></section>';
  });
  h+='<div class="end"><a class="btn" href="#book" data-close>Check dates</a></div></div>';
  tour.innerHTML=h; document.body.appendChild(tour);
  var lastFocus=null;
  function openTour(id){lastFocus=document.activeElement;tour.classList.add('open');document.body.classList.add('locked');tour.scrollTop=0;
    if(id){var s=tour.querySelector('#t-'+id);if(s)s.scrollIntoView();} tour.querySelector('.x').focus();}
  function closeTour(){tour.classList.remove('open');document.body.classList.remove('locked');if(lastFocus)lastFocus.focus();}
  tour.querySelector('.x').addEventListener('click',closeTour);
  tour.querySelector('[data-close]').addEventListener('click',closeTour);
  tour.querySelectorAll('.chips a').forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();tour.querySelector(a.getAttribute('href')).scrollIntoView({behavior:'smooth'});});});
  tour.querySelectorAll('.grid button').forEach(function(b){b.addEventListener('click',function(){openLb(+b.dataset.i);});});
  document.querySelectorAll('[data-tour]').forEach(function(b){b.addEventListener('click',function(){openTour(b.dataset.tour);});});
  document.querySelectorAll('.mosaic button').forEach(function(b){b.addEventListener('click',function(){
    var i=flat.findIndex(function(p){return p.src===b.dataset.src;});
    if(window.matchMedia('(max-width:760px)').matches)openLb(Math.max(i,0));else openTour(b.dataset.g);});});

  // ---- single photo viewer
  var lb=document.createElement('div'); lb.id='lb'; lb.setAttribute('role','dialog'); lb.setAttribute('aria-modal','true'); lb.setAttribute('aria-label','Photo viewer');
  lb.innerHTML='<div class="stage"><img alt=""></div><p class="cap"></p><button class="x" type="button">Close ✕</button><button class="prev" type="button" aria-label="Previous photo">←</button><button class="next" type="button" aria-label="Next photo">→</button>';
  document.body.appendChild(lb);
  var img=lb.querySelector('img'),cap=lb.querySelector('.cap'),cur=0;
  function show(){var p=flat[cur];img.src=p.src;img.alt=p.alt;cap.textContent=p.group+' · '+(cur+1)+' / '+flat.length;}
  function openLb(i){cur=i;show();lb.classList.add('open');document.body.classList.add('locked');lb.querySelector('.x').focus();}
  function closeLb(){lb.classList.remove('open');if(!tour.classList.contains('open'))document.body.classList.remove('locked');}
  function step(d){cur=(cur+d+flat.length)%flat.length;show();}
  lb.querySelector('.x').onclick=closeLb;
  lb.querySelector('.prev').onclick=function(){step(-1);};
  lb.querySelector('.next').onclick=function(){step(1);};
  lb.addEventListener('click',function(e){if(e.target===lb||e.target.classList.contains('stage'))closeLb();});
  var sx=0;lb.addEventListener('touchstart',function(e){sx=e.touches[0].clientX;},{passive:true});
  lb.addEventListener('touchend',function(e){var dx=e.changedTouches[0].clientX-sx;if(Math.abs(dx)>40)step(dx<0?1:-1);});
  document.addEventListener('keydown',function(e){
    if(lb.classList.contains('open')){if(e.key==='Escape')closeLb();if(e.key==='ArrowLeft')step(-1);if(e.key==='ArrowRight')step(1);return;}
    if(tour.classList.contains('open')&&e.key==='Escape')closeTour();
  });

  // ---- phone strip counter
  var strip=document.querySelector('.mosaic'),count=document.querySelector('.mosaic .count');
  if(strip&&count){strip.addEventListener('scroll',function(){var i=Math.round(strip.scrollLeft/strip.clientWidth)+1;count.textContent=i+' / '+flat.length;},{passive:true});}

  // ---- booking form
  var f=document.getElementById('enquiry');
  if(f){
    var max=+f.dataset.max||4,g=f.querySelector('[name=guests]');
    for(var k=1;k<=max;k++){var o=document.createElement('option');o.textContent=k;if(k===2)o.selected=true;g.appendChild(o);}
    var a=f.querySelector('[name=arrive]'),l=f.querySelector('[name=leave]');
    var today=new Date().toISOString().slice(0,10);a.min=today;l.min=today;
    a.addEventListener('change',function(){if(a.value){var d=new Date(a.value);d.setDate(d.getDate()+2);l.min=d.toISOString().slice(0,10);if(!l.value||l.value<l.min)l.value=l.min;}});
    var meta=document.querySelector('meta[name=booking-api]'),api=meta&&meta.content.replace(/\/$/,'');
    var btn=f.querySelector('button[type=submit]'),note=f.querySelector('.note'),qbox=f.querySelector('.quote');
    var eur=function(c){return '€'+(c/100).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});};
    var quoted=null,seq=0;
    function fail(msg){qbox.hidden=false;qbox.className='quote err';qbox.textContent=msg;quoted=null;btn.disabled=true;}
    function getQuote(){
      if(!api)return;
      quoted=null;btn.disabled=true;
      if(!a.value||!l.value){qbox.hidden=true;return;}
      var my=++seq;qbox.hidden=false;qbox.className='quote';qbox.textContent='Checking availability…';
      fetch(api+'/quote?'+new URLSearchParams({home:f.dataset.home,arrive:a.value,leave:l.value,guests:g.value}))
        .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
        .then(function(res){
          if(my!==seq)return;
          if(!res.ok)return fail(res.j.error||'These dates cannot be booked online.');
          var q=res.j;quoted=q;btn.disabled=false;
          qbox.className='quote ok';
          qbox.innerHTML='<p class="ok-line">Available</p><dl>'+
            '<dt>'+q.nights+' nights</dt><dd>'+eur(q.stay)+'</dd>'+
            (q.cleaning?'<dt>Cleaning</dt><dd>'+eur(q.cleaning)+'</dd>':'')+
            '<dt>Tourist tax ('+(+(q.taxRate*100).toFixed(1))+'%)</dt><dd>'+eur(q.tax)+'</dd>'+
            '<dt class="tot">Total</dt><dd class="tot">'+eur(q.total)+'</dd>'+
            '<dt class="dep">Pay now (1/3 deposit)</dt><dd class="dep">'+eur(q.deposit)+'</dd>'+
            '<dt>Due on arrival</dt><dd>'+eur(q.balance)+'</dd></dl>';
        })
        .catch(function(){if(my===seq)fail('We could not check these dates right now. Please try again, or email info@staalhouse.com.');});
    }
    if(api){
      btn.textContent='Book and pay deposit';btn.disabled=true;
      note.textContent='Live availability and prices. You pay 1/3 now through Stripe, with iDEAL | Wero, card or Apple Pay; the rest is due on arrival. Booking is confirmed straight away.';
      [a,l,g].forEach(function(el){el.addEventListener('change',getQuote);});
    }
    f.addEventListener('submit',function(e){
      e.preventDefault(); if(!f.reportValidity())return;
      var d=new FormData(f);
      if(api){
        if(!quoted)return;
        btn.disabled=true;btn.textContent='Opening secure payment…';
        fetch(api+'/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({home:f.dataset.home,arrive:d.get('arrive'),leave:d.get('leave'),guests:d.get('guests'),name:d.get('name'),email:d.get('email'),message:d.get('message')||''})})
          .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
          .then(function(res){if(res.ok&&res.j.url){window.location.href=res.j.url;return;}btn.textContent='Book and pay deposit';fail(res.j.error||'Something went wrong. Please try again.');})
          .catch(function(){btn.textContent='Book and pay deposit';btn.disabled=false;fail('Something went wrong. Please try again, or email info@staalhouse.com.');});
        return;
      }
      var body='Home: '+P.name+'\nArrive: '+d.get('arrive')+'\nLeave: '+d.get('leave')+'\nGuests: '+d.get('guests')+'\nName: '+d.get('name')+'\nEmail: '+d.get('email')+'\n\n'+(d.get('message')||'');
      f.querySelector('.sent').style.display='block';
      window.location.href='mailto:'+f.dataset.to+'?subject='+encodeURIComponent('Booking request · '+P.name)+'&body='+encodeURIComponent(body);
    });
  }

  // ---- phone booking bar hides when the form is on screen
  var bar=document.querySelector('.mbar'),card=document.getElementById('book');
  if(bar&&card&&'IntersectionObserver' in window){
    new IntersectionObserver(function(es){es.forEach(function(en){bar.classList.toggle('hide',en.isIntersecting);});},{threshold:.15}).observe(card);
  }
})();
