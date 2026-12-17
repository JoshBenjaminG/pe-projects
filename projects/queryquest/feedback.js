// Sound preferences stay on this device and never alter lesson progress.
let successVolume=0.5,successAudio=null,successTimer=null;
try{const saved=localStorage.getItem('queryquest-volume');if(saved!==null&&Number.isFinite(Number(saved)))successVolume=Math.min(1,Math.max(0,Number(saved)))}catch{}
function setSuccessVolume(value){
 successVolume=Math.min(1,Math.max(0,Number(value)||0));
 try{localStorage.setItem('queryquest-volume',String(successVolume))}catch{}
 const label=document.getElementById('volume-value');if(label)label.textContent=successVolume===0?'Muted':`${Math.round(successVolume*100)}%`;
}
async function playSuccessChime(){
 if(successVolume===0)return;
 try{
  const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;
  if(!successAudio)successAudio=new Audio();
  if(successAudio.state==='suspended')await successAudio.resume();
  const start=successAudio.currentTime,volume=successVolume;
  [523.25,659.25,783.99].forEach((frequency,i)=>{
   const tone=successAudio.createOscillator(),gain=successAudio.createGain(),at=start+i*0.11;
   tone.type='sine';tone.frequency.value=frequency;
   gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(volume*0.18,at+0.012);gain.gain.exponentialRampToValueAtTime(0.0001,at+0.42);
   tone.connect(gain);gain.connect(successAudio.destination);tone.start(at);tone.stop(at+0.44);
   tone.onended=()=>{tone.disconnect();gain.disconnect()};
  });
 }catch{} // A blocked or unavailable audio device must never interrupt grading.
}
function celebrateSuccess(first){
 playSuccessChime();
 clearTimeout(successTimer);document.querySelector('.success-celebration')?.remove();
 const toast=document.createElement('div');toast.className='success-celebration';toast.setAttribute('aria-hidden','true');
 const badge=document.createElement('span');badge.className='success-badge';badge.textContent='✓';
 const text=document.createElement('div'),heading=document.createElement('strong'),detail=document.createElement('small');
 heading.textContent='Nicely done!';detail.textContent=first?'Lesson complete · +25 XP':'Correct answer';text.append(heading,detail);toast.append(badge,text);document.body.append(toast);
 successTimer=setTimeout(()=>toast.remove(),2600);
}
function openOptions(){
 let dialog=document.getElementById('study-options');
 if(!dialog){dialog=document.createElement('dialog');dialog.id='study-options';dialog.setAttribute('aria-labelledby','options-title');dialog.innerHTML=`<form method="dialog"><div class="options-heading"><h2 id="options-title">Options</h2><button aria-label="Close options" value="close">×</button></div><label for="success-volume">Success chime volume <output id="volume-value" for="success-volume"></output></label><input id="success-volume" type="range" min="0" max="100" step="1"><p>Set to 0 to mute. Saved on this device.</p><button type="button" class="test-chime">Test chime</button></form>`;
 document.body.append(dialog);dialog.querySelector('input').addEventListener('input',e=>setSuccessVolume(Number(e.target.value)/100));dialog.querySelector('.test-chime').addEventListener('click',playSuccessChime);
 dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
 }
 dialog.querySelector('input').value=Math.round(successVolume*100);setSuccessVolume(successVolume);dialog.showModal();
}
