export interface ComicChapter {
  path: string;
  name: string;
  pages: string[];
}

export interface ComicBook {
  path: string;
  name: string;
  chapters: ComicChapter[];
  initialChapterPath?: string;
}

export interface ComicBookResult {
  success: boolean;
  book?: ComicBook;
  error?: string;
}
