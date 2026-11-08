const {app,BrowserWindow}=require('electron');
const path=require('path');
const dir=__dirname;
app.setPath('userData',path.join(dir,'user-data'));
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const w=new BrowserWindow({show:false,width:1000,height:800});
 try {
  await w.loadFile(path.join(dir,'index.html'));
  const checks=await w.webContents.executeJavaScript(`(async()=>{
   const wait=()=>new Promise(r=>setTimeout(r,80)); const out=[];
   const check=(value,name)=>{if(!value)throw Error(name);out.push(name)};
   await wait();
   check(document.querySelectorAll('.merge-task-group').length===3,'分组数量');
   check(document.querySelectorAll('.merge-task-group li').length===5,'每组视频');
   check(document.querySelector('.merge-task-group-status').textContent.includes('40%'),'组进度');
   check(document.querySelector('.merge-task-overall progress').value===20,'整体进度');
   document.querySelector('summary').click();check(!document.querySelector('details').open,'分组收起');
   document.querySelector('[aria-label="关闭合并任务面板"]').click();await wait();check(!document.querySelector('[role="dialog"]'),'关闭面板');
   window.renderTask('success');await wait();check(document.querySelector('.merge-task-output').textContent.includes('合并.mp4'),'完成后打开及输出路径');
   window.renderTask('error');await wait();check(document.querySelector('.merge-task-error').textContent.includes('合并测试错误'),'失败详情');
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait();check(!document.querySelector('[role="dialog"]'),'Escape 关闭');
   window.renderTask('canceled');await wait();check(document.querySelector('.merge-task-group-status').textContent.includes('已取消'),'取消状态');return out;
  })()`);
  w.setSize(480,640);await new Promise(r=>setTimeout(r,100));
  const fits=await w.webContents.executeJavaScript('(()=>{const r=document.querySelector(".merge-task-panel").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()');
  if(!fits)throw Error('窄窗口布局');
  console.log(checks.join('\n'));console.log('窄窗口布局');app.exit(0);
 } catch(error){console.error(error);app.exit(1)}
});
