/** 화면 표시용 권한 판단. 실제 권한 검사는 서버(GAS)가 한다. 여기서는 버튼을 보일지만 정한다. */
import { state } from './state.js';

export const isAdmin = () => Boolean(state.user && state.user.role === 'ADMIN');
const scope = () => (state.user && Array.isArray(state.user.siteScope) ? state.user.siteScope : []);
export const inScope = (siteId) => isAdmin() || scope().includes('*') || (Boolean(siteId) && scope().includes(siteId));
/** 사업장 표시(배지)가 필요한가: 관리자 또는 2개 이상 사업장을 보는 계정 */
export const showSites = () => isAdmin() || scope().includes('*') || scope().length > 1;
export const siteLabel = (id) => id || '공통';
/** 레시피 삭제 버튼: 관리자는 전부, 사업장 계정은 본인 사업장이 추가한 것만(공통=ownerSiteId 빈 값은 관리자만) */
export const canDeleteRecipe = (r) => isAdmin() || (Boolean(r.ownerSiteId) && inScope(r.ownerSiteId));
export const canDeletePhoto = (p) => isAdmin() || (p.kind === 'MEASURED' && inScope(p.siteId));
export const canAddMeasured = (menu) => inScope(menu.siteId);
