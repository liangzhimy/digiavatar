import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const MEDIA_DIR = path.join(DATA_DIR, 'media');
export const GNM_LAB_DIR = path.join(DATA_DIR, 'gnm-lab');
export const YOLIOKU_DIR = path.join(DATA_DIR, 'yolioku');
export const YOLIOKU_MEDIA_DIR = path.join(YOLIOKU_DIR, 'media');
export const YOLIOKU_CATALOG_PATH = path.join(YOLIOKU_DIR, 'catalog.json');
export const STORE_FILE_PATH = path.join(DATA_DIR, 'store.json');
export const BILLING_FILE_PATH = path.join(DATA_DIR, 'billing.json');
export const OPERATIONS_DB_PATH = path.join(DATA_DIR, 'operations.db');

export const SKILLS_ROOT_DIR = path.join(PROJECT_ROOT, 'server', 'skills');
export const BUILTIN_SKILLS_DIR = path.join(SKILLS_ROOT_DIR, 'builtin');
export const LIBRARY_SKILLS_DIR = path.join(SKILLS_ROOT_DIR, 'library');
export const OVERLAYS_DIR = path.join(SKILLS_ROOT_DIR, 'overlays');
export const STYLE_OVERLAYS_DIR = path.join(OVERLAYS_DIR, 'styles');
export const STAGE_TEMPLATES_DIR = path.join(SKILLS_ROOT_DIR, 'stage-templates');
export const IP_PLATFORMS_DIR = path.join(SKILLS_ROOT_DIR, 'ip-platforms');
export const PHOTO_SCENES_DIR = path.join(SKILLS_ROOT_DIR, 'photo-scenes');
export const PHOTO_LOOKBOOK_DIR = path.join(SKILLS_ROOT_DIR, 'photo-lookbook');
export const POSE_LIBRARY_DIR = path.join(SKILLS_ROOT_DIR, 'pose-library');
export const PHOTO_CHANNELS_DIR = path.join(SKILLS_ROOT_DIR, 'photo-channels');
export const PHOTO_REALISM_DIR = path.join(SKILLS_ROOT_DIR, 'photo-realism');
export const OPERATIONS_SKILLS_DIR = path.join(SKILLS_ROOT_DIR, 'operations');
export const LOOKBOOK_PUBLIC_DIR = path.join(PROJECT_ROOT, 'public', 'lookbook');
export const POSES_PUBLIC_DIR = path.join(PROJECT_ROOT, 'public', 'poses');
