import { AiAssistant, AiSettings, ColorMattingEditor, createBackgroundRemovalTool } from 'sang-ai-kit';
import type { AssistantTheme } from 'sang-ai-kit';
import { applyColorMatting } from 'sang-ai-kit/background-removal/colorMatting.ts';
import SessionList from 'sang-ai-kit/session-list';
import { Camera } from 'lucide-react';
import 'sang-ai-kit/style.css';

const theme: AssistantTheme = 'light';
Object.assign(window, { AiAssistant, AiSettings, ColorMattingEditor, createBackgroundRemovalTool, applyColorMatting, SessionList, Camera, theme });
