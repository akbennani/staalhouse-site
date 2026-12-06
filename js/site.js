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
    function coFail(msg){btn.disabled=false;btn.textContent=label();var e=qbox.querySelector('.co-err')||qbox.appendChild(document.createElement('p'));e.className='co-err';e.textContent=msg;}
    function label(){return quoted?'Reserve · pay '+eur(quoted.deposit)+' now':'Reserve';}
    function fail(msg){qbox.hidden=false;qbox.className='quote err';qbox.textContent=msg;quoted=null;btn.disabled=true;btn.textContent=label();}
    function getQuote(){
      if(!api)return;
      quoted=null;btn.disabled=true;btn.textContent=label();
      if(!a.value||!l.value){qbox.hidden=true;return;}
      var my=++seq;qbox.hidden=false;qbox.className='quote';qbox.textContent='Checking availability…';
      fetch(api+'/quote?'+new URLSearchParams({home:f.dataset.home,arrive:a.value,leave:l.value,guests:g.value}))
        .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
        .then(function(res){
          if(my!==seq)return;
          if(!res.ok)return fail(res.j.error||'These dates cannot be booked online.');
          var q=res.j;quoted=q;btn.disabled=false;btn.textContent=label();
          qbox.className='quote ok';
          qbox.innerHTML='<p class="ok-line">Available</p><dl>'+
            '<dt>'+q.nights+' nights</dt><dd>'+eur(q.stay)+'</dd>'+
            (q.cleaning?'<dt>Cleaning</dt><dd>'+eur(q.cleaning)+'</dd>':'')+
            '<dt>Tourist tax ('+(+(q.taxRate*100).toFixed(1))+'%)</dt><dd>'+eur(q.tax)+'</dd>'+
            '<dt class="tot">Total</dt><dd class="tot">'+eur(q.total)+'</dd>'+
            '<dt class="dep">Pay now to reserve (1/3)</dt><dd class="dep">'+eur(q.deposit)+'</dd>'+
            '<dt>Pay on arrival (2/3)</dt><dd>'+eur(q.balance)+'</dd></dl>';
        })
        .catch(function(){if(my===seq)fail('We could not check these dates right now. Please try again, or email info@staalhouse.com.');});
    }
    // ---- availability calendar (replaces the native date pickers when the booking API is on)
    function buildCalendar(){
      var row=a.closest('.row'); row.hidden=true; row.style.display='none';
      a.required=false;l.required=false;
      var box=document.createElement('div');box.className='cal';
      box.innerHTML='<div class="cal-head"><button type="button" class="cal-prev" aria-label="Previous month">‹</button><b class="cal-title"></b><button type="button" class="cal-next" aria-label="Next month">›</button></div>'+
        '<div class="cal-dow"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span></div>'+
        '<div class="cal-grid" role="grid"></div>'+
        '<p class="cal-sum" aria-live="polite">Select your arrival date</p>'+
        '<p class="cal-legend"><span class="lg free"></span>Available <span class="lg off"></span>Booked <button type="button" class="cal-clear">Clear dates</button></p>';
      row.parentNode.insertBefore(box,row);
      var grid=box.querySelector('.cal-grid'),title=box.querySelector('.cal-title'),sum=box.querySelector('.cal-sum');
      var days={},loaded={},maxDate=null,todayS=new Date().toISOString().slice(0,10);
      var view=new Date(todayS.slice(0,7)+'-01T00:00:00Z'),arr=null,dep=null;
      function ds(d){return d.toISOString().slice(0,10);}
      function add(s,n){return ds(new Date(Date.parse(s+'T00:00:00Z')+n*864e5));}
      function nice(s){return new Date(s+'T00:00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});}
      function load(from){
        var key=from.slice(0,7);if(loaded[key])return loaded[key];
        loaded[key]=fetch(api+'/availability?'+new URLSearchParams({home:f.dataset.home,from:from})).then(function(r){return r.json();}).then(function(j){
          if(j.maxDate)maxDate=j.maxDate;(j.days||[]).forEach(function(d){days[d.date]=d;});
        }).catch(function(){delete loaded[key];sum.textContent='Could not load availability. Please try again, or email info@staalhouse.com.';});
        return loaded[key];
      }
      // last possible departure after arrival s: the day after the last free night in a row
      function lastDep(s){var t=s;while(true){var n=add(t,1);var d=days[t];if(!d||!d.available)return t===s?null:t;if(!days[n])return n;t=n;}}
      function canCheckin(s){var d=days[s];return d&&d.checkin&&s>=todayS;}
      function canCheckout(s){
        if(!arr||s<=arr)return false;
        var dd=days[s];if(dd&&!dd.checkout)return false;
        var n=Math.round((Date.parse(s)-Date.parse(arr))/864e5);if(n<(days[arr].minStay||1))return false;
        for(var t=arr;t<s;t=add(t,1)){if(!days[t]||!days[t].available)return false;}
        return true;
      }
      function render(){
        var y=view.getUTCFullYear(),m=view.getUTCMonth();
        title.textContent=view.toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'});
        var first=new Date(Date.UTC(y,m,1)),pad=(first.getUTCDay()+6)%7,n=new Date(Date.UTC(y,m+1,0)).getUTCDate();
        var h='';for(var i=0;i<pad;i++)h+='<span></span>';
        for(var k=1;k<=n;k++){
          var s=ds(new Date(Date.UTC(y,m,k))),d=days[s],cls=[],ok=false,lbl=nice(s);
          var past=s<todayS,free=d&&d.available&&!past;
          if(!d||past||!d.available)cls.push('off');
          if(!arr||dep){ok=canCheckin(s);if(free&&!ok)cls.push('nocheckin');}
          else{ok=canCheckout(s)||canCheckin(s);if(canCheckout(s))cls.push('dep-ok');}
          if(arr&&s===arr)cls.push('sel','start');
          if(dep&&s===dep)cls.push('sel','end');
          if(arr&&dep&&s>arr&&s<dep)cls.push('range');
          if(s===todayS)cls.push('today');
          h+='<button type="button" data-d="'+s+'" class="'+cls.join(' ')+'"'+(ok?'':' disabled')+' aria-label="'+lbl+(free?', available':', not available')+'">'+k+'</button>';
        }
        grid.innerHTML=h;
        box.querySelector('.cal-prev').disabled=ds(view)<=todayS.slice(0,7)+'-01';
        box.querySelector('.cal-next').disabled=!!maxDate&&ds(new Date(Date.UTC(y,m+1,1)))>maxDate;
        if(!arr)sum.textContent='Select your arrival date';
        else if(!dep){var ms=days[arr].minStay||1;sum.textContent='Arrive '+nice(arr)+'. Now select your departure date'+(ms>1?' (minimum '+ms+' nights)':'')+'.';}
        else{var nn=Math.round((Date.parse(dep)-Date.parse(arr))/864e5);sum.textContent=nice(arr)+' → '+nice(dep)+' · '+nn+' night'+(nn>1?'s':'');}
      }
      function show(){var y=view.getUTCFullYear(),m=view.getUTCMonth();grid.classList.add('busy');
        Promise.all([load(ds(view)<todayS?todayS:ds(view)),load(ds(new Date(Date.UTC(y,m+1,1))))]).then(function(){grid.classList.remove('busy');render();});render();}
      box.querySelector('.cal-prev').onclick=function(){view=new Date(Date.UTC(view.getUTCFullYear(),view.getUTCMonth()-1,1));show();};
      box.querySelector('.cal-next').onclick=function(){view=new Date(Date.UTC(view.getUTCFullYear(),view.getUTCMonth()+1,1));show();};
      box.querySelector('.cal-clear').onclick=function(){arr=dep=null;a.value=l.value='';getQuote();render();};
      grid.addEventListener('click',function(e){
        var b2=e.target.closest('button[data-d]');if(!b2||b2.disabled)return;var s=b2.dataset.d;
        if(arr&&!dep&&canCheckout(s)){dep=s;a.value=arr;l.value=dep;getQuote();}
        else{arr=s;dep=null;a.value=l.value='';getQuote();var ld=lastDep(s);if(ld&&!days[ld])load(ld);}
        render();
      });
      show();
      return {ready:function(){return !!(a.value&&l.value);}};
    }
    if(api){
      btn.textContent=label();btn.disabled=true;
      note.textContent='Pay 1/3 now to confirm your stay, the rest on arrival. Secure payment with iDEAL | Wero, card or Apple Pay.';
      g.addEventListener('change',getQuote);
      var calendar=buildCalendar();
    }
    f.addEventListener('submit',function(e){
      e.preventDefault(); if(!f.reportValidity())return;
      var d=new FormData(f);
      if(api){
        if(!calendar.ready()){qbox.hidden=false;qbox.className='quote err';qbox.textContent='Please select your arrival and departure dates in the calendar.';return;}
        if(!quoted)return;
        btn.disabled=true;btn.textContent='Opening secure payment…';
        fetch(api+'/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({home:f.dataset.home,arrive:d.get('arrive'),leave:d.get('leave'),guests:d.get('guests'),name:d.get('name'),email:d.get('email'),message:d.get('message')||''})})
          .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
          .then(function(res){if(res.ok&&res.j.url){window.location.href=res.j.url;return;}coFail(res.j.error||'Something went wrong. Please try again.');})
          .catch(function(){coFail('Something went wrong. Please try again, or email info@staalhouse.com.');});
        return;
      }
      var body='Home: '+P.name+'\nArrive: '+d.get('arrive')+'\nLeave: '+d.get('leave')+'\nGuests: '+d.get('guests')+'\nName: '+d.get('name')+'\nEmail: '+d.get('email')+'\n\n'+(d.get('message')||'');
      f.querySelector('.sent').style.display='block';
      window.location.href='mailto:'+f.dataset.to+'?subject='+encodeURIComponent('Booking request · '+P.name)+'&body='+encodeURIComponent(body);
    });
  }

  // ---- "just a question" form (Web3Forms; falls back to email when no key is set)
  var ask=document.getElementById('ask');
  if(ask){
    var km=document.querySelector('meta[name=contact-key]'),key=km&&km.content,st=ask.querySelector('.ask-status'),sb=ask.querySelector('button[type=submit]');
    ask.addEventListener('submit',function(e){
      e.preventDefault(); if(!ask.reportValidity())return;
      var d=new FormData(ask);
      if(d.get('botcheck'))return;
      if(!key){window.location.href='mailto:info@staalhouse.com?subject='+encodeURIComponent('Question · '+P.name)+'&body='+encodeURIComponent(d.get('message')+'\n\n'+d.get('name'));return;}
      sb.disabled=true;st.textContent='Sending…';
      fetch('https://api.web3forms.com/submit',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({
        access_key:key,subject:'Question via staalhouse.com · '+P.name,from_name:'staalhouse.com',
        name:d.get('name'),email:d.get('email'),replyto:d.get('email'),home:P.name,message:d.get('message'),botcheck:false})})
        .then(function(r){return r.json();})
        .then(function(j){if(j.success){ask.reset();st.textContent='Thank you, we have your message and will reply by email soon.';}else{throw 0;}})
        .catch(function(){st.textContent='Sending failed. Please email us at info@staalhouse.com.';})
        .then(function(){sb.disabled=false;});
    });
  }

  // ---- phone booking bar hides when the form is on screen
  var bar=document.querySelector('.mbar'),card=document.getElementById('book');
  if(bar&&card&&'IntersectionObserver' in window){
    new IntersectionObserver(function(es){es.forEach(function(en){bar.classList.toggle('hide',en.isIntersecting);});},{threshold:.15}).observe(card);
  }
})();
