import { useDropdown } from "../lib/useDropdown";

// 로그인한 사용자 메뉴(KRDS 헤더의 "나의 메뉴": btn-navi my + 공식 드롭다운).
// 위에 이름·이메일, 가운데 "내 정보 수정", 아래 "로그아웃"(공식 header.html의 my-drop 구성).
export function AccountMenu({ name, email, mustChangePassword, onEdit, onLogout }: { name: string; email: string; mustChangePassword: boolean; onEdit: () => void; onLogout: () => void }) {
  const { open, setOpen, rootRef, buttonRef, menuId } = useDropdown();
  const warn = mustChangePassword ? " (비밀번호 변경 필요)" : "";

  return (
    <div className="krds-drop-wrap drop-right my-drop" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="btn-navi my"
        title={email}
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`${name} 내 정보 메뉴${warn}`}
        onClick={() => setOpen(!open)}
      >
        <span className="btn-navi-label">{name}</span>
        {mustChangePassword && <span className="navi-dot" aria-hidden="true" />}
      </button>
      {open && (
        <div className="drop-menu" id={menuId}>
          <div className="drop-in">
            <div className="drop-top">
              <p className="my-name">{name}님</p>
              <p className="my-email">{email}</p>
            </div>
            <ul className="drop-list">
              <li>
                <button
                  type="button"
                  className="item-link"
                  onClick={() => {
                    setOpen(false);
                    onEdit();
                  }}
                >
                  내 정보 수정
                  {mustChangePassword && <span className="text-danger">비밀번호 변경 필요</span>}
                </button>
              </li>
            </ul>
            <div className="drop-bottom">
              <button type="button" className="btn btn-text" onClick={onLogout}>
                <span className="svg-icon ico-logout" aria-hidden="true" />
                로그아웃
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
