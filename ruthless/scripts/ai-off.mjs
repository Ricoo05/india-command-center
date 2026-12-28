// The combined launcher runs without AI. Say so plainly, so the AI page does not look broken.
export function aiOffStatus(req,res){
  if(req.url!=='/api/ai/status'||req.method!=='GET')return false;
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify({enabled:false,model:'',remaining:0,notice:'AI generation is off here. You can still inspect inputs and attach a saved draft.'}));
  return true;
}
