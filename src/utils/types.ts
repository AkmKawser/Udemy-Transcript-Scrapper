export interface UdemyAssetDownloadUrl {
  file: string;
  label?: string;
}

export interface UdemySupplementaryAsset {
  _class?: string;
  id: number;
  title: string;
  filename?: string;
  asset_type: string;
  body?: string;
  data?: {
    body?: string;
  };
  download_urls?: Record<string, UdemyAssetDownloadUrl[]>;
  external_url?: string;
  slide_urls?: Array<string | UdemyAssetDownloadUrl>;
}

export interface DownloadedResource {
  id: number;
  title: string;
  filename: string;
  assetType: string;
  externalUrl?: string;
  data?: Uint8Array;
}

export interface UdemyCurriculumItem {
  _class: string;
  id: number;
  title: string;
  sort_order: number;
  asset?: {
    id: number;
    title: string;
    filename?: string;
    asset_type: string;
    body?: string;
    data?: {
      body?: string;
    };
    captions?: Array<{
      id?: number;
      locale_id?: string;
      language?: string;
      url?: string;
    }>;
    download_urls?: Record<string, UdemyAssetDownloadUrl[]>;
    external_url?: string;
    slide_urls?: Array<string | UdemyAssetDownloadUrl>;
  };
  supplementary_assets?: UdemySupplementaryAsset[];
  description?: string;
  type: 'chapter' | 'lecture' | 'quiz' | 'other';
  // Internal state
  isCompleted?: boolean;
  markdownContent?: string;
}

export interface ProcessingState {
  status: 'idle' | 'running' | 'paused' | 'completed' | 'error';
  courseId: number | null;
  courseTitle: string;
  totalLectures: number;
  completedLectures: number;
  percent?: number;
  currentTask: string;
  logs: string[];
  curriculum: UdemyCurriculumItem[];
  lastUpdated: number;
  /** time spent in earlier runs, start of this run, and the estimated finish */
  elapsedMs?: number;
  /** videos whose pictures could not be read, though trying later may work */
  incomplete?: number;
  /** videos that are copy protected: they never give pictures */
  protectedVideos?: number;
  /** the second bar, shown once every lecture is in */
  zip?: { label: 'Zipping' | 'Saving'; percent: number };
  runStartedAt?: number;
  expectedEnd?: number;
}

export type MessageAction = 'START' | 'PAUSE' | 'RESUME' | 'STOP' | 'GET_COURSE_INFO' | 'CLEANUP' | 'UNLOCK' | 'IS_RUNNING' | 'HAS_PAUSED' | 'FETCH_BINARY';

export interface MessagePayload {
  action: MessageAction;
  url?: string;
  /** read several videos at once */
  turbo?: boolean;
  /** which course Pause or Stop is meant for */
  courseId?: number;
}
