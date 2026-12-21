; 한 번 클릭 설치(oneClick)라 설치 중 고르는 화면은 없다. 바로가기는 바탕 화면·시작 메뉴에 모두 만든다.

; 받냥이가 켜질 때 등록하는 downcat:// 주소(확장이 꺼진 받냥이를 켜는 데 씀)를 제거할 때 지운다.
; 업데이트 때는 지우지 않는다. 안 지우면 확장이 없는 프로그램을 열려다 30초 뒤에야 실패한다.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\downcat"
  ${endif}
!macroend
