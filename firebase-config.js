// Firebase 웹앱 설정. 비워 두면(null) 로그인 없이 이 기기에만 저장하는 방식으로 동작합니다.
// 이 값은 공개되어도 되는 값입니다. 데이터 보호는 firestore.rules 가 담당합니다.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCKriaZHlmEIAQL1i7wZu-S5lEPHmpHLtI",
  authDomain: "elevator-site-manager.firebaseapp.com",
  projectId: "elevator-site-manager",
  storageBucket: "elevator-site-manager.firebasestorage.app",
  messagingSenderId: "392982188751",
  appId: "1:392982188751:web:821e9580098b8658c51dba"
};
// 웹 푸시(검사 접수 알림)용 공개 키: Firebase 콘솔 > 프로젝트 설정 > 클라우드 메시징 > 웹 푸시 인증서
window.FIREBASE_VAPID_KEY = "BLheI1JdBui8XBefwkBAST3Ak8F92ewuI0t__RXxUmM26cSaLhDTgDoOdIEvb5qPfstVdcOP659dD5EE6He6z4A";
// 카카오 지도 JavaScript 키 (주소 → 지도 위치, 지도 화면, 카카오내비). 등록한 사이트 도메인에서만 동작하는 공개용 키입니다.
window.KAKAO_JS_KEY = "134a88885fe35c97b26081d00cbdd62e";
