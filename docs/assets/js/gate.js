/** 서버 호출 창구. 서버 주소가 없으면(시연) 메모리 안의 가상 서버를 쓴다. */
import { CONFIG } from './config.js';
import * as api from './api.js';
import * as demo from './demo-api.js';

export const isDemo = () => !CONFIG.API_URL;
export const call = (action, payload = {}) => (isDemo() ? demo.call(action, payload) : api.call(action, payload));
