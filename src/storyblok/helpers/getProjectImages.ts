import { STORYBLOK_OAUTH_TOKEN, STORYBLOK_SPACE_ID } from 'astro:env/server';

import type { StoryblokAsset } from '#types/component-types-sb.js';

interface StoryblokAssetFolder {
	id: number;
	name: string;
	parent_id: number | null;
}

interface AssetFoldersResponse {
	asset_folders: StoryblokAssetFolder[];
}

interface AssetsResponse {
	assets: StoryblokAsset[];
}

let isFetched = false;
let imagesCache: StoryblokAsset[] = [];
/** When the last attempt failed : not asked again before a while (every page using it would else wait on it) */
let failedAt = 0;
const RETRY_AFTER = 10 * 60 * 1000;

// Utils :
const fisherYatesShuffle = (arr: StoryblokAsset[]): StoryblokAsset[] => {
	const shuffled = [...arr];
	for (let i = shuffled.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
	}
	return shuffled;
};

const fetchFromStoryblok = async <T>(endpoint: string, spaceId: string, token: string): Promise<T> => {
	const response = await fetch(`https://mapi.storyblok.com/v1/spaces/${spaceId}/${endpoint}`, {
		method: 'GET',
		headers: {
			Authorization: token,
			'Content-Type': 'application/json'
		}
	});

	if (!response.ok) {
		throw new Error(`API error: ${response.status}`);
	}

	return response.json();
};

// Methods :
export const fetchProjectImagesServer = async (): Promise<StoryblokAsset[]> => {
	if (isFetched && imagesCache.length > 0) return imagesCache;
	if (Date.now() - failedAt < RETRY_AFTER) return [];

	try {
		const spaceId = String(STORYBLOK_SPACE_ID);
		const token = STORYBLOK_OAUTH_TOKEN;
		const folderName = '[Pages] Projects';

		if (!spaceId || !token) {
			throw new Error('Missing STORYBLOK_SPACE_ID or STORYBLOK_OAUTH_TOKEN');
		}

		// Get all folders :
		const foldersData = await fetchFromStoryblok<AssetFoldersResponse>('asset_folders', spaceId, token);
		const folders = foldersData.asset_folders || [];

		const projectFolder = folders.find((folder) => folder.name === folderName);

		if (!projectFolder) {
			console.warn(`Folder "${folderName}" not found`);
			return [];
		}

		// Get all assets of the desired folder :
		const assetsData = await fetchFromStoryblok<AssetsResponse>(
			`assets?in_folder=${projectFolder.id}`,
			spaceId,
			token
		);

		const assets = assetsData.assets || [];

		if (assets.length === 0) {
			console.warn(`No images found in folder "${folderName}"`);
			return [];
		}

		const shuffled = fisherYatesShuffle(assets);

		imagesCache = shuffled;
		isFetched = true;

		return imagesCache;
	} catch (err) {
		failedAt = Date.now();
		console.error('Error fetching Storyblok images:', err);
		return [];
	}
};

export const getProjectImages = () => ({
	images: imagesCache
});
