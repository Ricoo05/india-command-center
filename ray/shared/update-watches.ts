import type { SourceUpdate } from './updates';
const normalize=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function watchTerms(value:string){return [...new Set(value.split(',').map(normalize).filter(term=>term.length>=2&&term.length<=60))].slice(0,15);}
export function matchesWatch(record:Pick<SourceUpdate,'title'|'summary'>,terms:string[]){
  const text=' '+normalize(record.title+' '+record.summary)+' ';
  return terms.some(term=>text.includes(' '+term+' '));
}
