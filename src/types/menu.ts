/** The services the menu lists, in place of its link to their folder */
export type MenuServices = {
	/** The services' folder (« services »), its menu link replaced by them */
	folder: string;
	/** In the CMS order */
	items: { label: string; link: string }[];
};
