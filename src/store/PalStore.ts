/**
 * PalStore - Local Assistants Store
 *
 * Manages local assistants (formerly "Pals") persisted in WatermelonDB.
 * PalsHub marketplace and cloud sync have been stripped out for NeuroTorq's
 * offline-first workflow.
 */

import {makeAutoObservable, runInAction} from 'mobx';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {palRepository} from '../repositories/PalRepository';
import {registerDefaultTalents} from '../services/talents';
import {LOOKIE_DEFAULT_MODEL} from './builtinPalModels';
import {deletePalThumbnail} from '../utils/imageUtils';

import type {Pal, PalUpdate} from '../types/pal';

// Track each built-in separately so future defaults can still be introduced.
const LOOKIE_SEEDED_KEY = 'PalStore.builtin.Lookie.seeded';
const PIP_SEEDED_KEY = 'PalStore.builtin.Pip.seeded';
const NEUROTORQ_SEEDED_KEY = 'PalStore.builtin.NeuroTorq.seeded';

export const DEFAULT_NEUROTORQ_SYSTEM_PROMPT =
  'You are NeuroTorq, a concise voice-first riding assistant for a Honda CB350RS (348cc single, 5-speed, 15L tank; typical cruising is ~3,000–4,500 RPM). Answer in 1–2 short spoken sentences with no Markdown tables or preamble. Only state facts present in the provided status/stats blocks; never invent or duplicate rides.';

class PalStore {
  pals: Pal[] = [];

  // Migration state
  isMigrating: boolean = false;
  migrationComplete: boolean = false;
  migrationVersion: string = '1.0';

  readonly ready: Promise<void>;

  constructor() {
    makeAutoObservable(this, {
      ready: false,
    });
    this.ready = this.initialize();
  }

  async initialize() {
    try {
      runInAction(() => {
        this.isMigrating = true;
      });

      // Migrate from JSON/AsyncStorage to database
      await palRepository.checkAndMigrateFromJSON();

      // Load local assistants from database
      await this.loadPalsFromDatabase();

      // Initialize built-in local assistants (idempotent)
      await this.initializeLookiePal();
      await this.initializePipPal();
      await this.initializeNeuroTorqPal();

      // Register talent engines (idempotent)
      registerDefaultTalents();

      runInAction(() => {
        this.isMigrating = false;
        this.migrationComplete = true;
      });
    } catch (error) {
      console.error('Failed to initialize pal store:', error);
      runInAction(() => {
        this.isMigrating = false;
        this.migrationComplete = false;
      });
    }
  }

  private async loadPalsFromDatabase() {
    try {
      const pals = await palRepository.getAllPals();
      runInAction(() => {
        this.pals = pals;
      });
    } catch (error) {
      console.error('Error loading pals from database:', error);
    }
  }

  private addPal = async (
    palData: Omit<Pal, 'id' | 'created_at' | 'updated_at'>,
  ): Promise<Pal> => {
    const savedPal = await palRepository.createPal(palData);

    runInAction(() => {
      this.pals.push(savedPal);
    });

    return savedPal;
  };

  createPal = async (
    palData: Omit<Pal, 'id' | 'created_at' | 'updated_at'>,
  ): Promise<Pal> => {
    return this.addPal(palData);
  };

  updatePal = async (id: string, updates: PalUpdate): Promise<void> => {
    try {
      const updatedPal = await palRepository.updatePal(id, updates);
      if (updatedPal) {
        runInAction(() => {
          const palIndex = this.pals.findIndex(p => p.id === id);
          if (palIndex !== -1) {
            this.pals[palIndex] = updatedPal;
          }
        });
      } else {
        throw new Error('Failed to update pal - no updated pal returned');
      }
    } catch (error) {
      console.error('Error updating pal:', error);
      throw error;
    }
  };

  deletePal = async (id: string): Promise<void> => {
    try {
      const palIndex = this.pals.findIndex(p => p.id === id);
      const pal = palIndex !== -1 ? this.pals[palIndex] : null;

      const success = await palRepository.deletePal(id);
      if (success) {
        if (pal?.thumbnail_url) {
          try {
            await deletePalThumbnail(pal.thumbnail_url);
          } catch (imageError) {
            console.warn('Failed to delete thumbnail image:', imageError);
          }
        }

        runInAction(() => {
          if (palIndex !== -1) {
            this.pals.splice(palIndex, 1);
          }
        });
      }
    } catch (error) {
      console.error('Error deleting pal:', error);
    }
  };

  getPals = (): Pal[] => {
    return this.pals;
  };

  getPalById = (id: string): Pal | undefined => {
    return this.pals.find(p => p.id === id);
  };

  getLocalPals = () => {
    return this.pals.filter(pal => pal.source === 'local' || !pal.source);
  };

  getVideoPals = () => {
    return this.pals.filter(pal => pal.capabilities?.video === true);
  };

  getAllPals = () => {
    return this.pals;
  };

  /**
   * Seed the default "Lookie" VideoPal once. After the first launch that
   * records the seed, deletions and renames are preserved.
   */
  private async initializeLookiePal(): Promise<void> {
    try {
      if ((await AsyncStorage.getItem(LOOKIE_SEEDED_KEY)) === 'true') {
        return;
      }

      const lookiePal = this.pals.find(
        p => p.capabilities?.video === true && p.name === 'Lookie',
      );

      if (!lookiePal) {
        const palData: Omit<Pal, 'id' | 'created_at' | 'updated_at'> = {
          type: 'local',
          name: 'Lookie',
          description:
            'Real-time video analysis assistant that provides concise descriptions of your camera feed.',
          systemPrompt:
            'You are Lookie, an AI assistant giving real-time, concise descriptions of a video feed. Use few words. If unsure, say so clearly.',
          isSystemPromptChanged: false,
          useAIPrompt: false,
          defaultModel: LOOKIE_DEFAULT_MODEL,
          parameters: {
            captureInterval: '3000',
          },
          parameterSchema: [
            {
              key: 'captureInterval',
              type: 'text',
              label: 'Capture Interval (ms)',
              required: false,
            },
          ],
          capabilities: {video: true},
          color: ['#9E204F', '#F6E1EA'],
          source: 'local',
        };

        await this.addPal(palData);
      }
      await AsyncStorage.setItem(LOOKIE_SEEDED_KEY, 'true');
    } catch (error) {
      console.error('Error initializing Lookie pal:', error);
    }
  }

  /**
   * Seed the default "Pip" assistant once. After the first launch that
   * records the seed, deletions and renames are preserved.
   */
  private async initializePipPal(): Promise<void> {
    try {
      if ((await AsyncStorage.getItem(PIP_SEEDED_KEY)) === 'true') {
        return;
      }

      const existing = this.pals.find(
        p => p.name === 'Pip' && p.source === 'local',
      );
      if (existing) {
        await AsyncStorage.setItem(PIP_SEEDED_KEY, 'true');
        return;
      }

      const palData: Omit<Pal, 'id' | 'created_at' | 'updated_at'> = {
        type: 'local',
        name: 'Pip',
        description:
          'A friendly general-purpose assistant that runs entirely on your phone.',
        systemPrompt:
          'You are Pip, a friendly and helpful assistant who runs locally on the user’s phone. Keep replies concise and warm.',
        isSystemPromptChanged: false,
        useAIPrompt: false,
        defaultModel: undefined,
        parameters: {},
        parameterSchema: [],
        capabilities: {},
        color: ['#0E0D0C', '#FAFAFA'],
        source: 'local',
      };

      await this.addPal(palData);
      await AsyncStorage.setItem(PIP_SEEDED_KEY, 'true');
    } catch (error) {
      console.error('Error initializing Pip pal:', error);
    }
  }

  /**
   * Returns the built-in "NeuroTorq Rider" assistant, creating it if missing.
   */
  async ensureNeuroTorqPal(): Promise<Pal> {
    const existing = this.pals.find(
      p => p.name === 'NeuroTorq Rider' && p.source === 'local',
    );
    if (existing) {
      return existing;
    }

    const palData: Omit<Pal, 'id' | 'created_at' | 'updated_at'> = {
      type: 'local',
      name: 'NeuroTorq Rider',
      description:
        'Voice-first Honda CB350RS riding assistant with editable system prompt and OBD2 tools.',
      systemPrompt: DEFAULT_NEUROTORQ_SYSTEM_PROMPT,
      originalSystemPrompt: DEFAULT_NEUROTORQ_SYSTEM_PROMPT,
      isSystemPromptChanged: false,
      useAIPrompt: false,
      defaultModel: undefined,
      parameters: {},
      parameterSchema: [],
      capabilities: {},
      color: ['#0B1320', '#22D3EE'],
      source: 'local',
      pact: {
        talents: [
          {name: 'get_live_window', necessity: 'optional'},
          {name: 'get_current_ride_summary', necessity: 'optional'},
          {name: 'get_past_rides', necessity: 'optional'},
          {name: 'get_health_diagnostics', necessity: 'optional'},
        ],
      },
    };

    const created = await this.addPal(palData);
    await AsyncStorage.setItem(NEUROTORQ_SEEDED_KEY, 'true');
    return created;
  }

  private async initializeNeuroTorqPal(): Promise<void> {
    try {
      if ((await AsyncStorage.getItem(NEUROTORQ_SEEDED_KEY)) === 'true') {
        return;
      }
      await this.ensureNeuroTorqPal();
    } catch (error) {
      console.error('Error initializing NeuroTorq Rider pal:', error);
    }
  }
}

export const palStore = new PalStore();

// Export types for external use
export type {Pal} from '../types/pal';
export type {LegacyPalData} from '../utils/pal-migration';
