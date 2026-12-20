import assert from 'node:assert/strict';
import { deflateRawSync, crc32 } from 'node:zlib';
import { readAnnotatorZip } from '../src/import-archive.js';

// Independent native-deflate fixtures exercise the ZIP reader without relying
// on Annotator's store-only ZIP writer or filesystem extraction.
export function makeZip(files, { method=8, flags=0, declaredSize } = {}) {
  const parts=[], central=[]; let offset=0;
  for(const [name,value] of files){
    const bytes=Buffer.from(value),encoded=Buffer.from(name),compressed=method===8?deflateRawSync(bytes):bytes,crc=crc32(bytes),size=declaredSize??bytes.length;
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(flags,6);local.writeUInt16LE(method,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(size,22);local.writeUInt16LE(encoded.length,26);
    parts.push(local,encoded,compressed);
    const header=Buffer.alloc(46);header.writeUInt32LE(0x02014b50);header.writeUInt16LE(20,4);header.writeUInt16LE(20,6);header.writeUInt16LE(flags,8);header.writeUInt16LE(method,10);header.writeUInt32LE(crc,16);header.writeUInt32LE(compressed.length,20);header.writeUInt32LE(size,24);header.writeUInt16LE(encoded.length,28);header.writeUInt32LE(offset,42);central.push(header,encoded);
    offset+=local.length+encoded.length+compressed.length;
  }
  const centralBytes=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(centralBytes.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...parts,centralBytes,end]);
}

export function storedEntries(bytes){
  const entries=[];let offset=0;
  while(offset+30<=bytes.length&&bytes.readUInt32LE(offset)===0x04034b50){
    assert.equal(bytes.readUInt16LE(offset+8),0);const length=bytes.readUInt32LE(offset+18),nameLength=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),start=offset+30,dataStart=start+nameLength+extra;
    entries.push([bytes.subarray(start,start+nameLength).toString('utf8'),bytes.subarray(dataStart,dataStart+length)]);offset=dataStart+length;
  }
  return entries;
}

const payload='{"schemaVersion":9,"items":[]}';
for(const method of [0,8]){
  const zip=await readAnnotatorZip(new Blob([makeZip([['manifest.json',payload],['originals/a.png',Buffer.from([1,2,3])]],{method})]));
  assert.equal(new TextDecoder().decode(await zip.read('manifest.json')),payload);assert(zip.has('originals/a.png'));
}
await assert.rejects(()=>readAnnotatorZip(new Blob([Buffer.from('not a zip')])),/complete ZIP/);
for(const path of ['../escape','/absolute','C:/drive','originals/../escape','originals\\escape'])await assert.rejects(()=>readAnnotatorZip(new Blob([makeZip([[path,'bad']])])),/unsafe/);
await assert.rejects(()=>readAnnotatorZip(new Blob([makeZip([['same','a'],['same','b']])])),/duplicate/);
await assert.rejects(()=>readAnnotatorZip(new Blob([makeZip([['encrypted','a']],{flags:1})])),/unsupported/);
await assert.rejects(()=>readAnnotatorZip(new Blob([makeZip([['large','a']],{declaredSize:129*1024*1024})])),/oversized/);
const corrupt=makeZip([['manifest.json',payload]],{method:0});corrupt[30+'manifest.json'.length]^=1;
const zip=await readAnnotatorZip(new Blob([corrupt]));await assert.rejects(()=>zip.read('manifest.json'),/integrity/);
console.log('PASS stored/deflated ZIPs, safe paths, duplicates/encryption/size limits and CRC integrity');
