export interface MenuItem {
  id: number;
  name: string;
  price: number;
  color: string;
  emoji: string | null;
  stock: number;
  is_active: boolean;
  display_order: number;
  image_url: string | null;
  is_sold_out: boolean;
  created_at: string;
  updated_at: string;
}

export interface Order {
  id: number;
  total_price: number;
  payment_method: string;
  payment_status: string;
  cashier_name: string | null;
  is_prepared: boolean;
  created_at: string;
}

export interface PopupEvent {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  /** 고정 수수료율(%) — 통계 정산 예상에 쓴다. 미설정이면 null */
  fee_percent?: number | null;
  /** 주말로 치는 요일(0=일 … 6=토) — 근무표 주말 인원 판정. 기본 [0,6] */
  weekend_days?: number[];
  /** 공휴일도 주말로 칠지 — 기본 true */
  holidays_as_weekend?: boolean;
  created_at: string;
}

// 팝업 휴무일 — 운영 기간 안이지만 영업하지 않는 날(백화점 정기휴점 등).
// 행이 있으면 휴무, 없으면 영업. 판정은 lib/closedDays.ts가 유일한 기준이다.
export interface PopupClosedDay {
  id: number;
  popup_id: number;
  closed_date: string; // YYYY-MM-DD
  reason: string | null;
  created_at: string;
}

// ── HR (인사관리) ─────────────────────────────────────────────────────────────

export interface AvailabilityRange {
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
}

export type StaffStatus = 'candidate' | 'confirmed' | 'inactive';
export type StaffRole = 'kitchen' | 'cashier';

// 앱 권한 역할 — user_profiles.worker_role / auth app_metadata.role에 저장됨 (권한 판단은 app_metadata만)
// (근무 역할인 StaffRole과는 별개 개념)
export type UserAppRole = 'admin' | 'manager' | 'user';

// 계정 관리에서 고를 수 있는 역할 — 주방 출근부 키오스크 계정(kiosk)을 포함한다.
// kiosk를 UserAppRole에 넣지 않은 이유: NavBar·useCurrentRole의 권한 서열(user < manager < admin)에
// 끼울 자리가 없고, 출근부 외 화면에서는 일반 직원보다도 좁게 다뤄야 한다.
export type AccountRole = UserAppRole | 'kiosk';
export const ACCOUNT_ROLE_LABEL: Record<AccountRole, string> = {
  admin: '관리자', manager: '매니저', user: '직원', kiosk: '출근부',
};

export interface StaffProfile {
  id: number;
  name: string;
  phone: string | null;
  bank_name: string | null;
  bank_account: string | null;
  staff_role: StaffRole;
  popup_id: number | null; // 캐셔만 사용, 주방은 null
  preferred_shift_ids: number[]; // roster_shifts.id 목록, 빈 배열 = 파트 무관
  preferred_days: number[]; // 0=일 ~ 6=토, 빈 배열 = 요일 무관
  available_ranges: AvailabilityRange[];
  has_health_cert: boolean;
  health_cert_url: string | null;
  wants_insurance: boolean;
  hourly_rate: number | null;
  max_days_per_week: number | null; // null = 무제한
  status: StaffStatus;
  notes: string | null;
  /** 가입 때 고른 근무지로 자동 생성된 임시 프로필 — 시급이 들어가기 전까지 인사에서 '배치 필요'로 보인다 */
  auto_created?: boolean;
  user_profile_id: string | null;
  sort_order: number;
  /** 출근부(키오스크) 명단에서 숨김 — 오늘 주방 근무표에 있으면 그래도 보인다 */
  attendance_hidden?: boolean;
  created_at: string;
  updated_at: string;
}

// 직원 ↔ 팝업 다대다 배정 — 한 직원이 여러 팝업을 오갈 수 있어 이력 보존을 위해 별도 테이블로 관리
export interface StaffPopupAssignment {
  id: number;
  staff_id: number;
  popup_id: number;
  created_at: string;
}

// 파트 — 단위(주방/팝업)별로 자유롭게 추가하는 근무 구간 (오전, 오후, 과일손질, 배송 ...)
export interface RosterShift {
  id: number;
  staff_role: StaffRole;
  popup_id: number | null;
  name: string;
  start_time: string;
  end_time: string;
  weekday_required: number;
  weekend_required: number;
  active_from: string | null; // YYYY-MM-DD, null = 제한 없음
  active_to: string | null;   // YYYY-MM-DD, null = 종료일 없음
  break_minutes: number;      // 이 파트의 고정 휴게시간(분) — 관리자가 파트관리에서 설정
  /** 주말(팝업 주말 요일·공휴일) 시간 — null이면 평일 값 사용 */
  weekend_start_time?: string | null;
  weekend_end_time?: string | null;
  weekend_break_minutes?: number | null;
  sort_order: number;
  created_at: string;
}

export interface RosterShiftRequirement {
  id: number;
  work_date: string;
  shift_id: number;
  required: number;
}

export interface RosterAssignment {
  id: number;
  work_date: string;
  shift_id: number;
  staff_id: number;
  staff_role: StaffRole;
  popup_id: number | null;
  start_time: string | null; // null이면 파트 기본 시간
  end_time: string | null;
  break_minutes: number | null; // null이면 기본 휴게시간(1시간) 적용, 값이 있으면 이 근무일만 그 값으로 오버라이드
  created_at: string;
  staff_profiles?: Pick<StaffProfile, 'id' | 'name' | 'phone' | 'status'>;
}

// ── Inventory ─────────────────────────────────────────────────────────────────

export interface Ingredient {
  id: string;
  name: string;
  category: '빵' | '크림' | '과일' | '패키지';
  color: string;
  unit_type: 'count' | 'weight';
  base_unit: string;
  total_count: number;
  reorder_at: number;
  vendor: string | null;
  lead_days: number | null;
  unit_price: number | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface RestockEvent {
  id: number;
  ingredient_id: string;
  delta: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

export type StorageObjectIcon = 'fridge' | 'freezer' | 'shelf' | 'box' | 'other';

export interface StorageObject {
  id: string;
  name: string;
  icon: StorageObjectIcon;
  pos_x: number;
  pos_y: number;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface StorageObjectItem {
  id: number;
  object_id: string;
  ingredient_id: string;
  created_at: string;
}

/** 보드 조회용: 오브젝트 + 연결된 ingredient_id 목록 */
export interface StorageObjectWithItems extends StorageObject {
  ingredient_ids: string[];
}

