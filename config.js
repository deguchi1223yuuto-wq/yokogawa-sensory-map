// Supabase の設定。Project Settings → API（または Data API）にある値を貼ってください。
// どちらもページに載せて公開する前提の値です（service_role / secret の鍵は絶対に入れないこと）。
window.SENSORY_CONFIG = {
  supabaseUrl: "https://bmrsipwxddtnaxwenvyb.supabase.co",
  supabaseAnonKey: "sb_publishable_uMIoIyuRZSIvDiqACb8Tnw_-B3kYEef",
  // まち歩き調査の写真・音声の送り先（Google Apps Script のウェブアプリの住所 …/exec）。設定がすむまで空のまま
  surveyUploadUrl: "https://script.google.com/macros/s/AKfycbyIlz6QDu56gV859VnsnpxRlMS69z_fDdhPCrBD8SeEn9atgT3T7h6CVzw4dhL6bZbv1A/exec"
};
