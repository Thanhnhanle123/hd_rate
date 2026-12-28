import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
export const token=()=>randomBytes(32).toString('hex');
export const digest=value=>createHash('sha256').update(value).digest('hex');
export function passwordValid(p){return typeof p==='string'&&p.length>=12&&p.length<=128}
export async function hashPassword(p){if(!passwordValid(p))throw Error('Mật khẩu cần 12–128 ký tự');const salt=randomBytes(16).toString('hex');return salt+':'+(await derive(p,salt,64)).toString('hex')}
export async function verifyPassword(p,hash){if(typeof p!=='string'||p.length>128)return false;const [salt,key]=String(hash||'').split(':');if(!/^[a-f0-9]{32}$/.test(salt||'')||! /^[a-f0-9]{128}$/.test(key||''))return false;return timingSafeEqual(Buffer.from(key,'hex'),await derive(p,salt,64))}
export const usernameValid=u=>typeof u==='string'&&/^[a-z0-9_.-]{3,40}$/.test(u);
export const normalizeUsername=u=>typeof u==='string'?u.trim().toLowerCase():'';
