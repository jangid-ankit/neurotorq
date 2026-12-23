import {
  schemaMigrations,
  createTable,
  addColumns,
} from '@nozbe/watermelondb/Schema/migrations';

export default schemaMigrations({
  migrations: [
    // Initial migration is handled by the schema
    {
      toVersion: 2,
      steps: [
        createTable({
          name: 'cached_pals',
          columns: [
            {name: 'palshub_id', type: 'string', isIndexed: true},
            {name: 'title', type: 'string'},
            {name: 'description', type: 'string', isOptional: true},
            {name: 'thumbnail_url', type: 'string', isOptional: true},
            {name: 'creator_id', type: 'string'},
            {name: 'creator_name', type: 'string', isOptional: true},
            {name: 'creator_avatar_url', type: 'string', isOptional: true},
            {name: 'protection_level', type: 'string'},
            {name: 'price_cents', type: 'number'},
            {name: 'allow_fork', type: 'boolean'},
            {name: 'average_rating', type: 'number', isOptional: true},
            {name: 'review_count', type: 'number'},
            {name: 'is_owned', type: 'boolean'},
            {name: 'categories', type: 'string'}, // JSON array
            {name: 'tags', type: 'string'}, // JSON array
            {name: 'system_prompt', type: 'string', isOptional: true},
            {name: 'model_settings', type: 'string'}, // JSON object
            {name: 'cached_at', type: 'number'},
            {name: 'created_at', type: 'number'},
            {name: 'updated_at', type: 'number'},
          ],
        }),
        createTable({
          name: 'user_library',
          columns: [
            {name: 'user_id', type: 'string', isIndexed: true},
            {name: 'palshub_id', type: 'string', isIndexed: true},
            {name: 'purchased_at', type: 'number'},
            {name: 'purchase_id', type: 'string', isOptional: true},
            {name: 'is_downloaded', type: 'boolean'},
            {name: 'download_path', type: 'string', isOptional: true},
            {name: 'created_at', type: 'number'},
          ],
        }),
        createTable({
          name: 'sync_status',
          columns: [
            {name: 'entity_type', type: 'string', isIndexed: true},
            {name: 'entity_id', type: 'string', isOptional: true},
            {name: 'last_sync', type: 'number'},
            {name: 'sync_version', type: 'string', isOptional: true},
            {name: 'status', type: 'string'},
            {name: 'error_message', type: 'string', isOptional: true},
            {name: 'created_at', type: 'number'},
            {name: 'updated_at', type: 'number'},
          ],
        }),
      ],
    },
    // Migration to version 3: Add local_pals table
    {
      toVersion: 3,
      steps: [
        createTable({
          name: 'local_pals',
          columns: [
            {name: 'name', type: 'string'},
            {name: 'system_prompt', type: 'string'},
            {name: 'original_system_prompt', type: 'string', isOptional: true},
            {name: 'is_system_prompt_changed', type: 'boolean'},
            {name: 'use_ai_prompt', type: 'boolean'},
            {name: 'default_model', type: 'string', isOptional: true}, // JSON stringified
            {name: 'prompt_generation_model', type: 'string', isOptional: true}, // JSON stringified
            {name: 'generating_prompt', type: 'string', isOptional: true},
            {name: 'color', type: 'string', isOptional: true}, // JSON stringified [string, string]
            {name: 'capabilities', type: 'string'}, // JSON stringified PalCapabilities
            {name: 'parameters', type: 'string'}, // JSON stringified Record<string, any>
            {name: 'parameter_schema', type: 'string'}, // JSON stringified ParameterDefinition[]
            {name: 'source', type: 'string'}, // 'local' | 'palshub'
            {name: 'palshub_id', type: 'string', isOptional: true},
            {name: 'creator_info', type: 'string', isOptional: true}, // JSON stringified
            {name: 'categories', type: 'string', isOptional: true}, // JSON stringified string[]
            {name: 'tags', type: 'string', isOptional: true}, // JSON stringified string[]
            {name: 'rating', type: 'number', isOptional: true},
            {name: 'review_count', type: 'number', isOptional: true},
            {name: 'protection_level', type: 'string', isOptional: true},
            {name: 'price_cents', type: 'number', isOptional: true},
            {name: 'is_owned', type: 'boolean', isOptional: true},
            {name: 'generation_settings', type: 'string', isOptional: true}, // JSON stringified
            {name: 'created_at', type: 'number'},
            {name: 'updated_at', type: 'number'},
          ],
        }),
      ],
    },
    // Migration to version 4: Add description column to local_pals
    {
      toVersion: 4,
      steps: [
        addColumns({
          table: 'local_pals',
          columns: [{name: 'description', type: 'string', isOptional: true}],
        }),
      ],
    },
    // Migration to version 5: Add thumbnail_url column to local_pals
    {
      toVersion: 5,
      steps: [
        addColumns({
          table: 'local_pals',
          columns: [{name: 'thumbnail_url', type: 'string', isOptional: true}],
        }),
      ],
    },
    // Migration to version 6: Add settings_source column to chat_sessions
    {
      toVersion: 6,
      steps: [
        addColumns({
          table: 'chat_sessions',
          columns: [
            {name: 'settings_source', type: 'string', isOptional: true},
          ],
        }),
      ],
    },
    // Migration to version 7: Add pact and greeting columns to local_pals
    {
      toVersion: 7,
      steps: [
        addColumns({
          table: 'local_pals',
          columns: [
            {name: 'pact', type: 'string', isOptional: true}, // JSON stringified { talents: TalentRef[] }
            {name: 'greeting', type: 'string', isOptional: true}, // JSON stringified Pal['greeting']
          ],
        }),
      ],
    },
    // Migration to version 8: Add pinned column to chat_sessions
    {
      toVersion: 8,
      steps: [
        addColumns({
          table: 'chat_sessions',
          columns: [{name: 'pinned', type: 'boolean'}],
        }),
      ],
    },
    // Migration to version 9: Add rides and ride_buckets tables for NeuroTorq telemetry
    {
      toVersion: 9,
      steps: [
        createTable({
          name: 'rides',
          columns: [
            {name: 'ride_id', type: 'string', isIndexed: true},
            {name: 'file_name', type: 'string'},
            {name: 'file_path', type: 'string'},
            {name: 'started_at_ms', type: 'number', isIndexed: true},
            {name: 'ended_at_ms', type: 'number', isOptional: true},
            {name: 'row_count', type: 'number'},
            {name: 'error_count', type: 'number'},
            {name: 'est_fuel_used_l', type: 'number'},
            {name: 'distance_est_km', type: 'number'},
            {name: 'avg_kmpl', type: 'number', isOptional: true},
            {name: 'max_rpm', type: 'number'},
            {name: 'max_speed_kmh', type: 'number'},
            {name: 'max_oil_temp_c', type: 'number', isOptional: true},
            {name: 'fuel_model', type: 'string'},
            {name: 'mil_on', type: 'boolean', isOptional: true},
            {name: 'dtc_count', type: 'number', isOptional: true},
            {name: 'mil_distance_km', type: 'number', isOptional: true},
            {name: 'created_at', type: 'number'},
            {name: 'updated_at', type: 'number'},
          ],
        }),
        createTable({
          name: 'ride_buckets',
          columns: [
            {name: 'ride_id', type: 'string', isIndexed: true},
            {name: 'bucket_start_ms', type: 'number', isIndexed: true},
            {name: 'duration_sec', type: 'number'},
            {name: 'sample_count', type: 'number'},
            {name: 'avg_rpm', type: 'number', isOptional: true},
            {name: 'max_rpm', type: 'number', isOptional: true},
            {name: 'avg_speed_kmh', type: 'number', isOptional: true},
            {name: 'max_speed_kmh', type: 'number', isOptional: true},
            {name: 'avg_map_kpa', type: 'number', isOptional: true},
            {name: 'avg_fuel_lh', type: 'number', isOptional: true},
            {name: 'avg_kmpl', type: 'number', isOptional: true},
            {name: 'avg_stft_pct', type: 'number', isOptional: true},
            {name: 'max_oil_temp_c', type: 'number', isOptional: true},
            {name: 'accel_pct', type: 'number', isOptional: true},
            {name: 'cruise_pct', type: 'number', isOptional: true},
            {name: 'decel_pct', type: 'number', isOptional: true},
            {name: 'created_at', type: 'number'},
          ],
        }),
      ],
    },
  ],
});
