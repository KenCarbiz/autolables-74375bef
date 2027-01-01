export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      acquisition_records: {
        Row: {
          acquisition_cost: number | null
          appraisal_value: number | null
          appraised_at: string | null
          channel: string | null
          created_at: string
          id: string
          instance_id: string
          source_record_id: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          acquisition_cost?: number | null
          appraisal_value?: number | null
          appraised_at?: string | null
          channel?: string | null
          created_at?: string
          id?: string
          instance_id: string
          source_record_id?: string | null
          tenant_id: string
        }
        Update: {
          acquisition_cost?: number | null
          appraisal_value?: number | null
          appraised_at?: string | null
          channel?: string | null
          created_at?: string
          id?: string
          instance_id?: string
          source_record_id?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "acquisition_records_instance_id_tenant_id_fkey"
            columns: ["instance_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "acquisition_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "acquisition_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      addendum_events: {
        Row: {
          actor: string | null
          actor_name: string | null
          addendum_id: string
          channel: string | null
          created_at: string
          details: Json | null
          event: string
          id: string
          signing_token: string | null
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          actor_name?: string | null
          addendum_id: string
          channel?: string | null
          created_at?: string
          details?: Json | null
          event: string
          id?: string
          signing_token?: string | null
        }
        Update: {
          actor?: string | null
          actor_name?: string | null
          addendum_id?: string
          channel?: string | null
          created_at?: string
          details?: Json | null
          event?: string
          id?: string
          signing_token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "addendum_events_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "addendums"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_events_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "deal_reconsent_required"
            referencedColumns: ["addendum_id"]
          },
        ]
      }
      addendum_signings: {
        Row: {
          acknowledgments: NonNullable<Json>
          addendum_id: string | null
          canonical_payload: Json | null
          content_hash: string | null
          created_at: string
          deal_token_id: string | null
          deal_version_id: string | null
          delivery_mileage: number | null
          esign_consent: Json | null
          id: string
          ip_address: string | null
          prep_sign_off_id: string | null
          price_overrides: Json | null
          return_completed_at: string | null
          return_delivery_mileage: number | null
          return_reason: string | null
          return_requested_at: string | null
          return_restocking_fee: number | null
          return_status: string | null
          return_window_closes_at: string | null
          server_ip: string | null
          server_ip_source: string | null
          server_observed_ip: string | null
          server_payload_hash: string | null
          signature_data: string | null
          signature_type: string | null
          signed_at: string
          signer_email: string | null
          signer_name: string | null
          signer_phone: string | null
          signer_type: string
          signing_location: Json | null
          tenant_id: string | null
          user_agent: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_listing_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          acknowledgments?: NonNullable<Json>
          addendum_id?: string | null
          canonical_payload?: Json | null
          content_hash?: string | null
          created_at?: string
          deal_token_id?: string | null
          deal_version_id?: string | null
          delivery_mileage?: number | null
          esign_consent?: Json | null
          id?: string
          ip_address?: string | null
          prep_sign_off_id?: string | null
          price_overrides?: Json | null
          return_completed_at?: string | null
          return_delivery_mileage?: number | null
          return_reason?: string | null
          return_requested_at?: string | null
          return_restocking_fee?: number | null
          return_status?: string | null
          return_window_closes_at?: string | null
          server_ip?: string | null
          server_ip_source?: string | null
          server_observed_ip?: string | null
          server_payload_hash?: string | null
          signature_data?: string | null
          signature_type?: string | null
          signed_at?: string
          signer_email?: string | null
          signer_name?: string | null
          signer_phone?: string | null
          signer_type: string
          signing_location?: Json | null
          tenant_id?: string | null
          user_agent?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin?: string | null
        }
        Update: {
          acknowledgments?: NonNullable<Json>
          addendum_id?: string | null
          canonical_payload?: Json | null
          content_hash?: string | null
          created_at?: string
          deal_token_id?: string | null
          deal_version_id?: string | null
          delivery_mileage?: number | null
          esign_consent?: Json | null
          id?: string
          ip_address?: string | null
          prep_sign_off_id?: string | null
          price_overrides?: Json | null
          return_completed_at?: string | null
          return_delivery_mileage?: number | null
          return_reason?: string | null
          return_requested_at?: string | null
          return_restocking_fee?: number | null
          return_status?: string | null
          return_window_closes_at?: string | null
          server_ip?: string | null
          server_ip_source?: string | null
          server_observed_ip?: string | null
          server_payload_hash?: string | null
          signature_data?: string | null
          signature_type?: string | null
          signed_at?: string
          signer_email?: string | null
          signer_name?: string | null
          signer_phone?: string | null
          signer_type?: string
          signing_location?: Json | null
          tenant_id?: string | null
          user_agent?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "addendum_signings_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "addendums"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "deal_reconsent_required"
            referencedColumns: ["addendum_id"]
          },
          {
            foreignKeyName: "addendum_signings_deal_token_id_fkey"
            columns: ["deal_token_id"]
            isOneToOne: false
            referencedRelation: "deal_signing_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_deal_version_id_fkey"
            columns: ["deal_version_id"]
            isOneToOne: false
            referencedRelation: "deal_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_prep_sign_off_id_fkey"
            columns: ["prep_sign_off_id"]
            isOneToOne: false
            referencedRelation: "prep_sign_offs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_vehicle_listing_id_fkey"
            columns: ["vehicle_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      addendums: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          addendum_date: string | null
          cobuyer_name: string | null
          cobuyer_signature_data: string | null
          cobuyer_signature_type: string | null
          cobuyer_signed_at: string | null
          content_hash: string | null
          created_at: string
          created_by: string | null
          customer_email: string | null
          customer_info: NonNullable<Json>
          customer_ip: string | null
          customer_name: string | null
          customer_signature_data: string | null
          customer_signature_type: string | null
          customer_signed_at: string | null
          deal_number: string | null
          dealer_snapshot: Json | null
          delivered_at: string | null
          delivered_by: string | null
          delivery_mileage: number | null
          employee_name: string | null
          employee_signature_data: string | null
          employee_signature_type: string | null
          employee_signed_at: string | null
          esign_consent: Json | null
          expected_total: number | null
          financing_input: Json | null
          frozen_snapshot: Json | null
          getready_dispatched_at: string | null
          id: string
          initials: Json | null
          lifecycle_status: string
          listing_slug: string | null
          locked_at: string | null
          optional_selections: Json | null
          price_overrides: Json | null
          price_verification_delta: number | null
          price_verification_method: string | null
          price_verification_status: string
          price_verified: boolean
          price_verified_at: string | null
          products_snapshot: NonNullable<Json>
          ready_at: string | null
          revised_from_id: string | null
          revision_reason: string | null
          revision_required_at: string | null
          sb766_add_on_precontract: Json | null
          sb766_financing_disclosure: Json | null
          sb766_three_day_return_ack: boolean | null
          scraped_advertised_price: number | null
          selling_price: number | null
          signing_location: Json | null
          signing_token: string | null
          status: string
          sticker_match_ack: boolean | null
          store_id: string | null
          tenant_id: string | null
          total_installed: number | null
          total_with_optional: number | null
          updated_at: string
          user_agent: string | null
          vehicle_file_id: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_price: number | null
          vehicle_state: string | null
          vehicle_stock: string | null
          vehicle_vin: string | null
          vehicle_ymm: string | null
          version_label: string | null
          warranty_ack: boolean | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          addendum_date?: string | null
          cobuyer_name?: string | null
          cobuyer_signature_data?: string | null
          cobuyer_signature_type?: string | null
          cobuyer_signed_at?: string | null
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          customer_email?: string | null
          customer_info?: NonNullable<Json>
          customer_ip?: string | null
          customer_name?: string | null
          customer_signature_data?: string | null
          customer_signature_type?: string | null
          customer_signed_at?: string | null
          deal_number?: string | null
          dealer_snapshot?: Json | null
          delivered_at?: string | null
          delivered_by?: string | null
          delivery_mileage?: number | null
          employee_name?: string | null
          employee_signature_data?: string | null
          employee_signature_type?: string | null
          employee_signed_at?: string | null
          esign_consent?: Json | null
          expected_total?: number | null
          financing_input?: Json | null
          frozen_snapshot?: Json | null
          getready_dispatched_at?: string | null
          id?: string
          initials?: Json | null
          lifecycle_status?: string
          listing_slug?: string | null
          locked_at?: string | null
          optional_selections?: Json | null
          price_overrides?: Json | null
          price_verification_delta?: number | null
          price_verification_method?: string | null
          price_verification_status?: string
          price_verified?: boolean
          price_verified_at?: string | null
          products_snapshot?: NonNullable<Json>
          ready_at?: string | null
          revised_from_id?: string | null
          revision_reason?: string | null
          revision_required_at?: string | null
          sb766_add_on_precontract?: Json | null
          sb766_financing_disclosure?: Json | null
          sb766_three_day_return_ack?: boolean | null
          scraped_advertised_price?: number | null
          selling_price?: number | null
          signing_location?: Json | null
          signing_token?: string | null
          status?: string
          sticker_match_ack?: boolean | null
          store_id?: string | null
          tenant_id?: string | null
          total_installed?: number | null
          total_with_optional?: number | null
          updated_at?: string
          user_agent?: string | null
          vehicle_file_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_price?: number | null
          vehicle_state?: string | null
          vehicle_stock?: string | null
          vehicle_vin?: string | null
          vehicle_ymm?: string | null
          version_label?: string | null
          warranty_ack?: boolean | null
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          addendum_date?: string | null
          cobuyer_name?: string | null
          cobuyer_signature_data?: string | null
          cobuyer_signature_type?: string | null
          cobuyer_signed_at?: string | null
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          customer_email?: string | null
          customer_info?: NonNullable<Json>
          customer_ip?: string | null
          customer_name?: string | null
          customer_signature_data?: string | null
          customer_signature_type?: string | null
          customer_signed_at?: string | null
          deal_number?: string | null
          dealer_snapshot?: Json | null
          delivered_at?: string | null
          delivered_by?: string | null
          delivery_mileage?: number | null
          employee_name?: string | null
          employee_signature_data?: string | null
          employee_signature_type?: string | null
          employee_signed_at?: string | null
          esign_consent?: Json | null
          expected_total?: number | null
          financing_input?: Json | null
          frozen_snapshot?: Json | null
          getready_dispatched_at?: string | null
          id?: string
          initials?: Json | null
          lifecycle_status?: string
          listing_slug?: string | null
          locked_at?: string | null
          optional_selections?: Json | null
          price_overrides?: Json | null
          price_verification_delta?: number | null
          price_verification_method?: string | null
          price_verification_status?: string
          price_verified?: boolean
          price_verified_at?: string | null
          products_snapshot?: NonNullable<Json>
          ready_at?: string | null
          revised_from_id?: string | null
          revision_reason?: string | null
          revision_required_at?: string | null
          sb766_add_on_precontract?: Json | null
          sb766_financing_disclosure?: Json | null
          sb766_three_day_return_ack?: boolean | null
          scraped_advertised_price?: number | null
          selling_price?: number | null
          signing_location?: Json | null
          signing_token?: string | null
          status?: string
          sticker_match_ack?: boolean | null
          store_id?: string | null
          tenant_id?: string | null
          total_installed?: number | null
          total_with_optional?: number | null
          updated_at?: string
          user_agent?: string | null
          vehicle_file_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_price?: number | null
          vehicle_state?: string | null
          vehicle_stock?: string | null
          vehicle_vin?: string | null
          vehicle_ymm?: string | null
          version_label?: string | null
          warranty_ack?: boolean | null
        }
        Relationships: [
          {
            foreignKeyName: "addendums_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendums_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendums_vehicle_file_id_fkey"
            columns: ["vehicle_file_id"]
            isOneToOne: false
            referencedRelation: "vehicle_files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendums_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      admin_policy_applications: {
        Row: {
          applied_by: string | null
          created_at: string
          idempotency_key: string
          policy: string
          requested: NonNullable<Json>
          result: NonNullable<Json>
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          applied_by?: string | null
          created_at?: string
          idempotency_key: string
          policy: string
          requested: NonNullable<Json>
          result: NonNullable<Json>
          tenant_id: string
        }
        Update: {
          applied_by?: string | null
          created_at?: string
          idempotency_key?: string
          policy?: string
          requested?: NonNullable<Json>
          result?: NonNullable<Json>
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_policy_applications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "admin_policy_applications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      advertised_price_crawl_attempts: {
        Row: {
          attempts: number
          detail: string | null
          first_attempt_at: string
          http_status: number | null
          id: string
          last_attempt_at: string
          outcome: string
          render_status: number | null
          resolved_at: string | null
          source_label: string
          source_url: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          detail?: string | null
          first_attempt_at?: string
          http_status?: number | null
          id?: string
          last_attempt_at?: string
          outcome: string
          render_status?: number | null
          resolved_at?: string | null
          source_label?: string
          source_url?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          attempts?: number
          detail?: string | null
          first_attempt_at?: string
          http_status?: number | null
          id?: string
          last_attempt_at?: string
          outcome?: string
          render_status?: number | null
          resolved_at?: string | null
          source_label?: string
          source_url?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: []
      }
      advertised_prices: {
        Row: {
          advertised_price: number
          captured_at: string
          captured_by: string | null
          captured_method: string | null
          created_at: string
          id: string
          notes: string | null
          screenshot_bucket: string
          screenshot_sha256: string | null
          screenshot_url: string | null
          source_channel: string
          source_url: string | null
          store_id: string | null
          tenant_id: string
          updated_at: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          advertised_price: number
          captured_at?: string
          captured_by?: string | null
          captured_method?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          screenshot_bucket?: string
          screenshot_sha256?: string | null
          screenshot_url?: string | null
          source_channel?: string
          source_url?: string | null
          store_id?: string | null
          tenant_id: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin: string
        }
        Update: {
          advertised_price?: number
          captured_at?: string
          captured_by?: string | null
          captured_method?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          screenshot_bucket?: string
          screenshot_sha256?: string | null
          screenshot_url?: string | null
          source_channel?: string
          source_url?: string | null
          store_id?: string | null
          tenant_id?: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "advertised_prices_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      app_entitlements: {
        Row: {
          activated_at: string
          app_slug: string
          created_at: string
          expires_at: string | null
          id: string
          metadata: NonNullable<Json>
          plan_tier: string
          renewed_at: string | null
          seat_limit: number | null
          status: string
          stripe_subscription_id: string | null
          stripe_subscription_item_id: string | null
          tenant_id: string
          trial_ends_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string
          app_slug: string
          created_at?: string
          expires_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          plan_tier?: string
          renewed_at?: string | null
          seat_limit?: number | null
          status?: string
          stripe_subscription_id?: string | null
          stripe_subscription_item_id?: string | null
          tenant_id: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Update: {
          activated_at?: string
          app_slug?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          plan_tier?: string
          renewed_at?: string | null
          seat_limit?: number | null
          status?: string
          stripe_subscription_id?: string | null
          stripe_subscription_item_id?: string | null
          tenant_id?: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_entitlements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "app_entitlements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          content_hash: string | null
          created_at: string
          details: NonNullable<Json>
          entity_id: string
          entity_type: string
          id: string
          ip_address: string | null
          prev_hash: string | null
          row_hash: string | null
          store_id: string | null
          user_agent: string | null
          user_email: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          content_hash?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id: string
          entity_type: string
          id?: string
          ip_address?: string | null
          prev_hash?: string | null
          row_hash?: string | null
          store_id?: string | null
          user_agent?: string | null
          user_email?: string | null
          user_id?: string | null
        }
        Update: {
          action?: string
          content_hash?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string
          entity_type?: string
          id?: string
          ip_address?: string | null
          prev_hash?: string | null
          row_hash?: string | null
          store_id?: string | null
          user_agent?: string | null
          user_email?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      autofilm_mpi_events: {
        Row: {
          event_id: string
          event_type: string | null
          inspection_id: string | null
          occurred_at: string | null
          outcome: string
          received_at: string
          tenant_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          event_id: string
          event_type?: string | null
          inspection_id?: string | null
          occurred_at?: string | null
          outcome: string
          received_at?: string
          tenant_id?: string | null
          vin?: string | null
        }
        Update: {
          event_id?: string
          event_type?: string | null
          inspection_id?: string | null
          occurred_at?: string | null
          outcome?: string
          received_at?: string
          tenant_id?: string | null
          vin?: string | null
        }
        Relationships: []
      }
      autofilm_mpi_videos: {
        Row: {
          approved_at: string
          created_at: string
          expires_at: string | null
          id: string
          inspection_id: string
          last_event_id: string
          last_occurred_at: string
          public_view: NonNullable<Json>
          recorded_at: string
          tenant_id: string
          updated_at: string
          vehicle_instance_id: string | null
          vin: string
          withdrawn_at: string | null
        }
        ComputedFields: never
        Insert: {
          approved_at: string
          created_at?: string
          expires_at?: string | null
          id?: string
          inspection_id: string
          last_event_id: string
          last_occurred_at: string
          public_view: NonNullable<Json>
          recorded_at: string
          tenant_id: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vin: string
          withdrawn_at?: string | null
        }
        Update: {
          approved_at?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          inspection_id?: string
          last_event_id?: string
          last_occurred_at?: string
          public_view?: NonNullable<Json>
          recorded_at?: string
          tenant_id?: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vin?: string
          withdrawn_at?: string | null
        }
        Relationships: []
      }
      autofilm_ownership_connections: {
        Row: {
          autofilm_rooftop_id: string
          created_at: string
          enabled: boolean
          enabled_at: string | null
          enabled_by: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          autofilm_rooftop_id: string
          created_at?: string
          enabled?: boolean
          enabled_at?: string | null
          enabled_by?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          autofilm_rooftop_id?: string
          created_at?: string
          enabled?: boolean
          enabled_at?: string | null
          enabled_by?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "autofilm_ownership_connections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autofilm_ownership_connections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autofilm_ownership_events: {
        Row: {
          event_id: string
          event_type: string
          id: string
          instance_id: string | null
          milestone_id: string | null
          outcome_code: string
          payload_checksum: string
          receipt: NonNullable<Json>
          received_at: string
          revision: number
          sale_ref: string
          status: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          event_type: string
          id?: string
          instance_id?: string | null
          milestone_id?: string | null
          outcome_code: string
          payload_checksum: string
          receipt: NonNullable<Json>
          received_at?: string
          revision: number
          sale_ref: string
          status: string
          tenant_id: string
          vin: string
        }
        Update: {
          event_id?: string
          event_type?: string
          id?: string
          instance_id?: string | null
          milestone_id?: string | null
          outcome_code?: string
          payload_checksum?: string
          receipt?: NonNullable<Json>
          received_at?: string
          revision?: number
          sale_ref?: string
          status?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "autofilm_ownership_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autofilm_ownership_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autolabels_usage_events: {
        Row: {
          created_at: string
          created_by: string | null
          entity_id: string | null
          entity_type: string | null
          feature_key: string
          id: string
          metadata: NonNullable<Json>
          metric_key: string
          quantity: number
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          entity_id?: string | null
          entity_type?: string | null
          feature_key: string
          id?: string
          metadata?: NonNullable<Json>
          metric_key: string
          quantity?: number
          tenant_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          entity_id?: string | null
          entity_type?: string | null
          feature_key?: string
          id?: string
          metadata?: NonNullable<Json>
          metric_key?: string
          quantity?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autolabels_usage_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autolabels_usage_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_access_appearance: {
        Row: {
          enabled_variant_ids: string[]
          id: number
          mode: string
          selected_variant_id: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          enabled_variant_ids?: string[]
          id?: number
          mode?: string
          selected_variant_id?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          enabled_variant_ids?: string[]
          id?: number
          mode?: string
          selected_variant_id?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      autospy_access_cursors: {
        Row: {
          position: number
          scope: string
        }
        ComputedFields: never
        Insert: {
          position?: number
          scope: string
        }
        Update: {
          position?: number
          scope?: string
        }
        Relationships: []
      }
      autospy_access_visits: {
        Row: {
          config_version: number
          created_at: string
          rooftop_scope: string
          user_id: string
          variant_id: string
          visit_id: string
        }
        ComputedFields: never
        Insert: {
          config_version: number
          created_at?: string
          rooftop_scope: string
          user_id: string
          variant_id: string
          visit_id: string
        }
        Update: {
          config_version?: number
          created_at?: string
          rooftop_scope?: string
          user_id?: string
          variant_id?: string
          visit_id?: string
        }
        Relationships: []
      }
      autospy_accountability_grants: {
        Row: {
          action: string
          enabled: boolean
          expires_at: string
          granted_at: string
          granted_by: string
          lifecycle_command_id: string | null
          lifecycle_revision: number
          member_accepted_at: string
          member_id: string
          member_role: string
          membership_generation: string | null
          membership_history_position: number
          store_id: string
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          enabled?: boolean
          expires_at: string
          granted_at?: string
          granted_by: string
          lifecycle_command_id?: string | null
          lifecycle_revision?: number
          member_accepted_at: string
          member_id: string
          member_role: string
          membership_generation?: string | null
          membership_history_position?: number
          store_id: string
          tenant_id: string
          user_id: string
        }
        Update: {
          action?: string
          enabled?: boolean
          expires_at?: string
          granted_at?: string
          granted_by?: string
          lifecycle_command_id?: string | null
          lifecycle_revision?: number
          member_accepted_at?: string
          member_id?: string
          member_role?: string
          membership_generation?: string | null
          membership_history_position?: number
          store_id?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_accountability_grants_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_accountability_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_accountability_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_activation_requests: {
        Row: {
          created_at: string
          id: string
          oem: string
          plan: string
          requested_by: string
          rooftop_id: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          oem: string
          plan: string
          requested_by: string
          rooftop_id: string
          status?: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          oem?: string
          plan?: string
          requested_by?: string
          rooftop_id?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_activation_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_activation_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_audit: {
        Row: {
          action: string
          actor_id: string | null
          actor_kind: string
          after: Json | null
          before: Json | null
          created_at: string
          id: number
          rooftop_id: string | null
          subject: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_kind: string
          after?: Json | null
          before?: Json | null
          created_at?: string
          id?: number
          rooftop_id?: string | null
          subject?: string | null
          tenant_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_kind?: string
          after?: Json | null
          before?: Json | null
          created_at?: string
          id?: number
          rooftop_id?: string | null
          subject?: string | null
          tenant_id?: string | null
        }
        Relationships: []
      }
      autospy_billing_events: {
        Row: {
          event_created_at: string
          oem: string
          outcome: string
          payload_sha256: string
          provider_event_id: string
          received_at: string
          rooftop_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          event_created_at: string
          oem: string
          outcome: string
          payload_sha256: string
          provider_event_id: string
          received_at?: string
          rooftop_id: string
          tenant_id: string
        }
        Update: {
          event_created_at?: string
          oem?: string
          outcome?: string
          payload_sha256?: string
          provider_event_id?: string
          received_at?: string
          rooftop_id?: string
          tenant_id?: string
        }
        Relationships: []
      }
      autospy_change_events: {
        Row: {
          basis_version: string
          classification: string
          created_at: string
          dealer_id: string
          id: string
          listing_instance_id: string
          metric: string
          new_cents: number
          new_observation_id: string
          old_cents: number
          old_observation_id: string
          vin: string
          window_from: string
          window_to: string
        }
        ComputedFields: never
        Insert: {
          basis_version: string
          classification: string
          created_at?: string
          dealer_id: string
          id: string
          listing_instance_id: string
          metric: string
          new_cents: number
          new_observation_id: string
          old_cents: number
          old_observation_id: string
          vin: string
          window_from: string
          window_to: string
        }
        Update: {
          basis_version?: string
          classification?: string
          created_at?: string
          dealer_id?: string
          id?: string
          listing_instance_id?: string
          metric?: string
          new_cents?: number
          new_observation_id?: string
          old_cents?: number
          old_observation_id?: string
          vin?: string
          window_from?: string
          window_to?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_change_events_dealer_id_fkey"
            columns: ["dealer_id"]
            isOneToOne: false
            referencedRelation: "autospy_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_change_events_new_observation_id_fkey"
            columns: ["new_observation_id"]
            isOneToOne: false
            referencedRelation: "autospy_observations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_change_events_old_observation_id_fkey"
            columns: ["old_observation_id"]
            isOneToOne: false
            referencedRelation: "autospy_observations"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_collection_runs: {
        Row: {
          completed_at: string | null
          dealer_id: string
          id: number
          pages: number | null
          provider: string
          reason: string | null
          row_count: number | null
          run_key: string
          skipped: number | null
          started_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          dealer_id: string
          id?: number
          pages?: number | null
          provider: string
          reason?: string | null
          row_count?: number | null
          run_key: string
          skipped?: number | null
          started_at?: string
          status: string
        }
        Update: {
          completed_at?: string | null
          dealer_id?: string
          id?: number
          pages?: number | null
          provider?: string
          reason?: string | null
          row_count?: number | null
          run_key?: string
          skipped?: number | null
          started_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_collection_runs_dealer_id_fkey"
            columns: ["dealer_id"]
            isOneToOne: false
            referencedRelation: "autospy_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_competitor_tiers: {
        Row: {
          code: string
          commercial_allowance: number
          enabled: boolean
          reason: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          code: string
          commercial_allowance: number
          enabled?: boolean
          reason: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          code?: string
          commercial_allowance?: number
          enabled?: boolean
          reason?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: []
      }
      autospy_directory: {
        Row: {
          address: string | null
          city: string | null
          coverage: string
          domain: string | null
          franchises: string[]
          group_id: string | null
          id: string
          lat: number | null
          lng: number | null
          name: string
          provider: string
          provider_dealer_id: string
          refreshed_at: string
          state: string | null
          zip: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          city?: string | null
          coverage?: string
          domain?: string | null
          franchises?: string[]
          group_id?: string | null
          id: string
          lat?: number | null
          lng?: number | null
          name: string
          provider: string
          provider_dealer_id: string
          refreshed_at?: string
          state?: string | null
          zip?: string | null
        }
        Update: {
          address?: string | null
          city?: string | null
          coverage?: string
          domain?: string | null
          franchises?: string[]
          group_id?: string | null
          id?: string
          lat?: number | null
          lng?: number | null
          name?: string
          provider?: string
          provider_dealer_id?: string
          refreshed_at?: string
          state?: string | null
          zip?: string | null
        }
        Relationships: []
      }
      autospy_entitlements: {
        Row: {
          billing_ref: string | null
          cancel_at_period_end: boolean
          created_at: string
          id: string
          last_event_at: string | null
          oem: string
          paid_through: string | null
          plan: string
          rooftop_id: string
          source: string
          status: string
          tenant_id: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          billing_ref?: string | null
          cancel_at_period_end?: boolean
          created_at?: string
          id?: string
          last_event_at?: string | null
          oem: string
          paid_through?: string | null
          plan: string
          rooftop_id: string
          source: string
          status: string
          tenant_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          billing_ref?: string | null
          cancel_at_period_end?: boolean
          created_at?: string
          id?: string
          last_event_at?: string | null
          oem?: string
          paid_through?: string | null
          plan?: string
          rooftop_id?: string
          source?: string
          status?: string
          tenant_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "autospy_entitlements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_entitlements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_event_reviews: {
        Row: {
          assigned_to: string | null
          event_id: string
          rooftop_id: string
          state: string
          tenant_id: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          event_id: string
          rooftop_id: string
          state?: string
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          assigned_to?: string | null
          event_id?: string
          rooftop_id?: string
          state?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "autospy_event_reviews_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "autospy_change_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_event_reviews_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_event_reviews_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_management_grant_history: {
        Row: {
          action: string
          actor_id: string
          actor_member_id: string
          actor_membership_generation: string
          command_id: string
          database_actor: string
          occurred_at: string
          operation: string
          prior_grant: Json | null
          reason: string
          request: NonNullable<Json>
          result_grant: NonNullable<Json>
          revision: number
          store_id: string
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          actor_member_id: string
          actor_membership_generation: string
          command_id: string
          database_actor: string
          occurred_at?: string
          operation: string
          prior_grant?: Json | null
          reason: string
          request: NonNullable<Json>
          result_grant: NonNullable<Json>
          revision: number
          store_id: string
          tenant_id: string
          user_id: string
        }
        Update: {
          action?: string
          actor_id?: string
          actor_member_id?: string
          actor_membership_generation?: string
          command_id?: string
          database_actor?: string
          occurred_at?: string
          operation?: string
          prior_grant?: Json | null
          reason?: string
          request?: NonNullable<Json>
          result_grant?: NonNullable<Json>
          revision?: number
          store_id?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: []
      }
      autospy_membership_generation_history: {
        Row: {
          actor_id: string | null
          after_membership: Json | null
          after_tenant_id: string | null
          after_user_id: string | null
          before_membership: Json | null
          before_tenant_id: string | null
          before_user_id: string | null
          database_actor: string
          member_id: string
          occurred_at: string
          operation: string
          reason: string
          sequence: number
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          after_membership?: Json | null
          after_tenant_id?: string | null
          after_user_id?: string | null
          before_membership?: Json | null
          before_tenant_id?: string | null
          before_user_id?: string | null
          database_actor: string
          member_id: string
          occurred_at?: string
          operation: string
          reason: string
          sequence?: never
        }
        Update: {
          actor_id?: string | null
          after_membership?: Json | null
          after_tenant_id?: string | null
          after_user_id?: string | null
          before_membership?: Json | null
          before_tenant_id?: string | null
          before_user_id?: string | null
          database_actor?: string
          member_id?: string
          occurred_at?: string
          operation?: string
          reason?: string
          sequence?: never
        }
        Relationships: []
      }
      autospy_morning_delivery_controls_v2_candidate: {
        Row: {
          actor_id: string
          actor_member_id: string
          actor_membership_generation: string
          command_id: string
          created_at: string
          database_actor: string
          enabled: boolean
          expected_revision: number
          oem: string
          policy_revision: number
          reason: string
          request: NonNullable<Json>
          revision: number
          store_id: string
          tenant_id: string
          valid_until: string
          watchlist_id: string
          window_seconds: number
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          actor_member_id: string
          actor_membership_generation: string
          command_id: string
          created_at: string
          database_actor: string
          enabled?: boolean
          expected_revision: number
          oem: string
          policy_revision: number
          reason: string
          request: NonNullable<Json>
          revision: number
          store_id: string
          tenant_id: string
          valid_until: string
          watchlist_id: string
          window_seconds: number
        }
        Update: {
          actor_id?: string
          actor_member_id?: string
          actor_membership_generation?: string
          command_id?: string
          created_at?: string
          database_actor?: string
          enabled?: boolean
          expected_revision?: number
          oem?: string
          policy_revision?: number
          reason?: string
          request?: NonNullable<Json>
          revision?: number
          store_id?: string
          tenant_id?: string
          valid_until?: string
          watchlist_id?: string
          window_seconds?: number
        }
        Relationships: [
          {
            foreignKeyName: "autospy_morning_delivery_cont_watchlist_id_policy_revision_fkey"
            columns: ["watchlist_id", "policy_revision"]
            isOneToOne: false
            referencedRelation: "autospy_morning_policies_v2_candidate"
            referencedColumns: ["watchlist_id", "revision"]
          },
        ]
      }
      autospy_morning_notification_intents_v2_candidate: {
        Row: {
          channel: string
          condition: string
          created_at: string
          recipient_grant_command_id: string
          recipient_grant_revision: number
          recipient_member_id: string
          recipient_membership_generation: string
          recipient_user_id: string
          report_id: string
          state: string
        }
        ComputedFields: never
        Insert: {
          channel?: string
          condition: string
          created_at: string
          recipient_grant_command_id: string
          recipient_grant_revision: number
          recipient_member_id: string
          recipient_membership_generation: string
          recipient_user_id: string
          report_id: string
          state?: string
        }
        Update: {
          channel?: string
          condition?: string
          created_at?: string
          recipient_grant_command_id?: string
          recipient_grant_revision?: number
          recipient_member_id?: string
          recipient_membership_generation?: string
          recipient_user_id?: string
          report_id?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_morning_notification_intents_v2_candidat_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "autospy_morning_reports_v2_candidate"
            referencedColumns: ["report_id"]
          },
        ]
      }
      autospy_morning_policies_v2_candidate: {
        Row: {
          actor_id: string
          actor_member_id: string
          actor_membership_generation: string
          command_id: string
          contract_ref: string
          created_at: string
          database_actor: string
          decoder_revision: string
          delivery_local_time: string
          enabled: boolean
          oem: string
          publisher_user_id: string
          reason: string
          recipient_user_ids: string[]
          request: NonNullable<Json>
          revision: number
          store_id: string
          tenant_id: string
          timezone: string
          valid_until: string
          watchlist_id: string
          weekdays: number[]
          autospy_morning_current_packet_candidate: Json | null
        }
        ComputedFields: "autospy_morning_current_packet_candidate"
        Insert: {
          actor_id: string
          actor_member_id: string
          actor_membership_generation: string
          command_id: string
          contract_ref: string
          created_at: string
          database_actor: string
          decoder_revision: string
          delivery_local_time: string
          enabled?: boolean
          oem: string
          publisher_user_id: string
          reason: string
          recipient_user_ids: string[]
          request: NonNullable<Json>
          revision: number
          store_id: string
          tenant_id: string
          timezone: string
          valid_until: string
          watchlist_id: string
          weekdays: number[]
        }
        Update: {
          actor_id?: string
          actor_member_id?: string
          actor_membership_generation?: string
          command_id?: string
          contract_ref?: string
          created_at?: string
          database_actor?: string
          decoder_revision?: string
          delivery_local_time?: string
          enabled?: boolean
          oem?: string
          publisher_user_id?: string
          reason?: string
          recipient_user_ids?: string[]
          request?: NonNullable<Json>
          revision?: number
          store_id?: string
          tenant_id?: string
          timezone?: string
          valid_until?: string
          watchlist_id?: string
          weekdays?: number[]
        }
        Relationships: []
      }
      autospy_morning_reports_v2_candidate: {
        Row: {
          delivery_local_time: string
          due_at: string | null
          expires_at: string
          local_date: string
          oem: string
          policy_revision: number
          published_at: string
          publisher_user_id: string
          report_as_of: string
          report_id: string
          source_fingerprint: string
          store_id: string
          tenant_id: string
          timezone: string
          watchlist_fingerprint: string
          watchlist_id: string
          watchlist_version: number
        }
        ComputedFields: never
        Insert: {
          delivery_local_time: string
          due_at?: string | null
          expires_at: string
          local_date: string
          oem: string
          policy_revision: number
          published_at: string
          publisher_user_id: string
          report_as_of: string
          report_id?: string
          source_fingerprint: string
          store_id: string
          tenant_id: string
          timezone: string
          watchlist_fingerprint: string
          watchlist_id: string
          watchlist_version: number
        }
        Update: {
          delivery_local_time?: string
          due_at?: string | null
          expires_at?: string
          local_date?: string
          oem?: string
          policy_revision?: number
          published_at?: string
          publisher_user_id?: string
          report_as_of?: string
          report_id?: string
          source_fingerprint?: string
          store_id?: string
          tenant_id?: string
          timezone?: string
          watchlist_fingerprint?: string
          watchlist_id?: string
          watchlist_version?: number
        }
        Relationships: []
      }
      autospy_morning_seen_commands_v2_candidate: {
        Row: {
          command_id: string
          database_actor: string
          delivery_command_id: string
          delivery_revision: number
          item_version: string
          oem: string
          policy_revision: number
          recipient_grant_command_id: string
          recipient_grant_revision: number
          recipient_member_id: string
          recipient_membership_generation: string
          recipient_user_id: string
          recorded_at: string
          report_id: string
          request: NonNullable<Json>
          seen_at: string
          store_id: string
          tenant_id: string
          watchlist_id: string
        }
        ComputedFields: never
        Insert: {
          command_id: string
          database_actor: string
          delivery_command_id: string
          delivery_revision: number
          item_version: string
          oem: string
          policy_revision: number
          recipient_grant_command_id: string
          recipient_grant_revision: number
          recipient_member_id: string
          recipient_membership_generation: string
          recipient_user_id: string
          recorded_at: string
          report_id: string
          request: NonNullable<Json>
          seen_at: string
          store_id: string
          tenant_id: string
          watchlist_id: string
        }
        Update: {
          command_id?: string
          database_actor?: string
          delivery_command_id?: string
          delivery_revision?: number
          item_version?: string
          oem?: string
          policy_revision?: number
          recipient_grant_command_id?: string
          recipient_grant_revision?: number
          recipient_member_id?: string
          recipient_membership_generation?: string
          recipient_user_id?: string
          recorded_at?: string
          report_id?: string
          request?: NonNullable<Json>
          seen_at?: string
          store_id?: string
          tenant_id?: string
          watchlist_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_morning_seen_commands_v2_candidate_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "autospy_morning_reports_v2_candidate"
            referencedColumns: ["report_id"]
          },
          {
            foreignKeyName: "autospy_morning_seen_commands_watchlist_id_delivery_revisi_fkey"
            columns: ["watchlist_id", "delivery_revision"]
            isOneToOne: false
            referencedRelation: "autospy_morning_delivery_controls_v2_candidate"
            referencedColumns: ["watchlist_id", "revision"]
          },
        ]
      }
      autospy_observations: {
        Row: {
          build: NonNullable<Json>
          content_sha256: string | null
          dealer_id: string
          expires_at: string | null
          fetched_at: string
          id: string
          listing_instance_id: string
          msrp_cents: number | null
          observed_at: string | null
          price: NonNullable<Json>
          processed_at: string
          provider: string
          source_url: string | null
          stock: string | null
          v2_contract_ref: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          build: NonNullable<Json>
          content_sha256?: string | null
          dealer_id: string
          expires_at?: string | null
          fetched_at: string
          id: string
          listing_instance_id: string
          msrp_cents?: number | null
          observed_at?: string | null
          price: NonNullable<Json>
          processed_at?: string
          provider: string
          source_url?: string | null
          stock?: string | null
          v2_contract_ref?: string | null
          vin: string
        }
        Update: {
          build?: NonNullable<Json>
          content_sha256?: string | null
          dealer_id?: string
          expires_at?: string | null
          fetched_at?: string
          id?: string
          listing_instance_id?: string
          msrp_cents?: number | null
          observed_at?: string | null
          price?: NonNullable<Json>
          processed_at?: string
          provider?: string
          source_url?: string | null
          stock?: string | null
          v2_contract_ref?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_observations_dealer_id_fkey"
            columns: ["dealer_id"]
            isOneToOne: false
            referencedRelation: "autospy_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_offers: {
        Row: {
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          oem: string
          premium_note: string | null
          premium_offered: boolean
          rooftop_id: string
          standard_note: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          expires_at: string
          id?: string
          oem: string
          premium_note?: string | null
          premium_offered?: boolean
          rooftop_id: string
          standard_note?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          oem?: string
          premium_note?: string | null
          premium_offered?: boolean
          rooftop_id?: string
          standard_note?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_offers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_offers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_outbox: {
        Row: {
          attempts: number
          channel: string
          created_at: string
          id: number
          idempotency_key: string
          last_error: string | null
          recipient_user_id: string
          report_id: string
          report_version: number
          rooftop_id: string
          sent_at: string | null
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          channel: string
          created_at?: string
          id?: number
          idempotency_key: string
          last_error?: string | null
          recipient_user_id: string
          report_id: string
          report_version: number
          rooftop_id: string
          sent_at?: string | null
          status?: string
          tenant_id: string
        }
        Update: {
          attempts?: number
          channel?: string
          created_at?: string
          id?: number
          idempotency_key?: string
          last_error?: string | null
          recipient_user_id?: string
          report_id?: string
          report_version?: number
          rooftop_id?: string
          sent_at?: string | null
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_outbox_report_id_report_version_fkey"
            columns: ["report_id", "report_version"]
            isOneToOne: false
            referencedRelation: "autospy_reports"
            referencedColumns: ["id", "version"]
          },
          {
            foreignKeyName: "autospy_outbox_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_outbox_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_own_price_admission_candidate: {
        Row: {
          advertised_cents: number
          expires_at: string
          listing_id: string
          observed_at: string
          price_basis: string
          source_receipt: string
          store_id: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          advertised_cents: number
          expires_at: string
          listing_id: string
          observed_at: string
          price_basis: string
          source_receipt: string
          store_id: string
          tenant_id: string
          vin: string
        }
        Update: {
          advertised_cents?: number
          expires_at?: string
          listing_id?: string
          observed_at?: string
          price_basis?: string
          source_receipt?: string
          store_id?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_own_price_admission_candidate_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_own_price_admission_candidate_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_own_price_admission_candidate_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_own_price_admission_history_candidate: {
        Row: {
          actor_id: string
          advertised_cents: number | null
          database_actor: unknown
          decision: string
          expires_at: string | null
          id: number
          listing_id: string | null
          observed_at: string | null
          policy_version: number
          reason: string
          reason_code: string
          receipt_id: string | null
          receipt_sha256: string | null
          recorded_at: string
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          advertised_cents?: number | null
          database_actor?: unknown
          decision: string
          expires_at?: string | null
          id?: never
          listing_id?: string | null
          observed_at?: string | null
          policy_version: number
          reason: string
          reason_code: string
          receipt_id?: string | null
          receipt_sha256?: string | null
          recorded_at?: string
          store_id: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          advertised_cents?: number | null
          database_actor?: unknown
          decision?: string
          expires_at?: string | null
          id?: never
          listing_id?: string | null
          observed_at?: string | null
          policy_version?: number
          reason?: string
          reason_code?: string
          receipt_id?: string | null
          receipt_sha256?: string | null
          recorded_at?: string
          store_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_own_price_admission_h_tenant_id_store_id_policy_ve_fkey"
            columns: ["tenant_id", "store_id", "policy_version"]
            isOneToOne: false
            referencedRelation: "autospy_own_price_source_policy_candidate"
            referencedColumns: ["tenant_id", "store_id", "version"]
          },
          {
            foreignKeyName: "autospy_own_price_admission_history_candidate_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "autospy_own_price_receipt_candidate"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_own_price_receipt_candidate: {
        Row: {
          actor_id: string
          advertised_cents: number | null
          artifact_ref: string
          artifact_sha256: string
          cash_proof_sha256: string | null
          cash_terms_verified: boolean
          conditional_discount_cents: number | null
          currency: string | null
          database_actor: unknown
          event_at: string
          extractor_revision: string
          finance_required: boolean | null
          id: string
          identity_proof_sha256: string | null
          identity_verified: boolean
          listing_id: string
          membership_required: boolean | null
          observation_time_verified: boolean
          observed_at: string | null
          observed_vin: string | null
          origin_auth_revision: string
          origin_proof_sha256: string | null
          origin_verified: boolean
          outcome: string
          policy_version: number
          price_basis: string
          reason: string
          record_sha256: string
          recorded_at: string
          sequence: number
          source_event_id: string
          source_expires_at: string | null
          source_url: string
          store_id: string
          tenant_id: string
          time_proof_sha256: string | null
          trade_required: boolean | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          advertised_cents?: number | null
          artifact_ref: string
          artifact_sha256: string
          cash_proof_sha256?: string | null
          cash_terms_verified?: boolean
          conditional_discount_cents?: number | null
          currency?: string | null
          database_actor?: unknown
          event_at: string
          extractor_revision: string
          finance_required?: boolean | null
          id?: string
          identity_proof_sha256?: string | null
          identity_verified?: boolean
          listing_id: string
          membership_required?: boolean | null
          observation_time_verified?: boolean
          observed_at?: string | null
          observed_vin?: string | null
          origin_auth_revision: string
          origin_proof_sha256?: string | null
          origin_verified?: boolean
          outcome: string
          policy_version: number
          price_basis?: string
          reason: string
          record_sha256?: string
          recorded_at?: string
          sequence?: never
          source_event_id: string
          source_expires_at?: string | null
          source_url: string
          store_id: string
          tenant_id: string
          time_proof_sha256?: string | null
          trade_required?: boolean | null
          vin: string
        }
        Update: {
          actor_id?: string
          advertised_cents?: number | null
          artifact_ref?: string
          artifact_sha256?: string
          cash_proof_sha256?: string | null
          cash_terms_verified?: boolean
          conditional_discount_cents?: number | null
          currency?: string | null
          database_actor?: unknown
          event_at?: string
          extractor_revision?: string
          finance_required?: boolean | null
          id?: string
          identity_proof_sha256?: string | null
          identity_verified?: boolean
          listing_id?: string
          membership_required?: boolean | null
          observation_time_verified?: boolean
          observed_at?: string | null
          observed_vin?: string | null
          origin_auth_revision?: string
          origin_proof_sha256?: string | null
          origin_verified?: boolean
          outcome?: string
          policy_version?: number
          price_basis?: string
          reason?: string
          record_sha256?: string
          recorded_at?: string
          sequence?: never
          source_event_id?: string
          source_expires_at?: string | null
          source_url?: string
          store_id?: string
          tenant_id?: string
          time_proof_sha256?: string | null
          trade_required?: boolean | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_own_price_receipt_can_tenant_id_store_id_policy_ve_fkey"
            columns: ["tenant_id", "store_id", "policy_version"]
            isOneToOne: false
            referencedRelation: "autospy_own_price_source_policy_candidate"
            referencedColumns: ["tenant_id", "store_id", "version"]
          },
          {
            foreignKeyName: "autospy_own_price_receipt_candidate_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_own_price_source_policy_candidate: {
        Row: {
          actor_id: string
          certification_ref: string
          database_actor: unknown
          enabled: boolean
          extractor_revision: string
          max_age_seconds: number
          origin_auth_revision: string
          reason: string
          recorded_at: string
          source_origin: string
          store_id: string
          tenant_id: string
          valid_until: string
          version: number
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          certification_ref: string
          database_actor?: unknown
          enabled?: boolean
          extractor_revision: string
          max_age_seconds: number
          origin_auth_revision: string
          reason: string
          recorded_at?: string
          source_origin: string
          store_id: string
          tenant_id: string
          valid_until: string
          version?: number
        }
        Update: {
          actor_id?: string
          certification_ref?: string
          database_actor?: unknown
          enabled?: boolean
          extractor_revision?: string
          max_age_seconds?: number
          origin_auth_revision?: string
          reason?: string
          recorded_at?: string
          source_origin?: string
          store_id?: string
          tenant_id?: string
          valid_until?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "autospy_own_price_source_policy_candidate_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_own_price_source_policy_candidate_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_own_price_source_policy_candidate_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_positions: {
        Row: {
          calculated_at: string
          listing_id: string
          oem: string
          position: NonNullable<Json>
          result_version: string
          rooftop_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          calculated_at: string
          listing_id: string
          oem: string
          position: NonNullable<Json>
          result_version: string
          rooftop_id: string
          tenant_id: string
        }
        Update: {
          calculated_at?: string
          listing_id?: string
          oem?: string
          position?: NonNullable<Json>
          result_version?: string
          rooftop_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_positions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_positions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_release_controls: {
        Row: {
          enabled: boolean
          reason: string | null
          scope: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          reason?: string | null
          scope: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          enabled?: boolean
          reason?: string | null
          scope?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      autospy_reports: {
        Row: {
          coverage: string
          expires_at: string | null
          generated_at: string
          id: string
          local_date: string
          oem: string
          report: NonNullable<Json>
          rooftop_id: string
          tenant_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          coverage: string
          expires_at?: string | null
          generated_at: string
          id: string
          local_date: string
          oem: string
          report: NonNullable<Json>
          rooftop_id: string
          tenant_id: string
          version: number
        }
        Update: {
          coverage?: string
          expires_at?: string | null
          generated_at?: string
          id?: string
          local_date?: string
          oem?: string
          report?: NonNullable<Json>
          rooftop_id?: string
          tenant_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "autospy_reports_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_reports_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_review_requests: {
        Row: {
          assigned_to: string | null
          created_at: string
          event_id: string | null
          external_requester_id: string | null
          id: string
          listing_id: string
          note: string | null
          requested_by: string | null
          requested_via: string
          requester_name: string | null
          requester_role: string | null
          rooftop_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          created_at?: string
          event_id?: string | null
          external_requester_id?: string | null
          id?: string
          listing_id: string
          note?: string | null
          requested_by?: string | null
          requested_via?: string
          requester_name?: string | null
          requester_role?: string | null
          rooftop_id: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          created_at?: string
          event_id?: string | null
          external_requester_id?: string | null
          id?: string
          listing_id?: string
          note?: string | null
          requested_by?: string | null
          requested_via?: string
          requester_name?: string | null
          requester_role?: string | null
          rooftop_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_review_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_review_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_rollout_alert: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          alert_key: string
          first_at: string
          kind: string
          last_at: string
          message: string
          occurrences: number
          scope: string
          severity: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          alert_key: string
          first_at?: string
          kind: string
          last_at?: string
          message: string
          occurrences?: number
          scope: string
          severity: string
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          alert_key?: string
          first_at?: string
          kind?: string
          last_at?: string
          message?: string
          occurrences?: number
          scope?: string
          severity?: string
        }
        Relationships: []
      }
      autospy_rollout_ceiling: {
        Row: {
          approved_at: string
          approved_by: string
          budget_revision: string
          cap_count: number | null
          cap_microusd: number | null
          period: string
          reason: string
          scope_key: string
          scope_kind: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string
          approved_by: string
          budget_revision: string
          cap_count?: number | null
          cap_microusd?: number | null
          period: string
          reason: string
          scope_key: string
          scope_kind: string
        }
        Update: {
          approved_at?: string
          approved_by?: string
          budget_revision?: string
          cap_count?: number | null
          cap_microusd?: number | null
          period?: string
          reason?: string
          scope_key?: string
          scope_kind?: string
        }
        Relationships: []
      }
      autospy_rollout_ceiling_history: {
        Row: {
          approved_by: string
          budget_revision: string
          changed_at: string
          id: number
          new_cap_count: number | null
          new_cap_microusd: number | null
          old_cap_count: number | null
          old_cap_microusd: number | null
          period: string
          reason: string
          scope_key: string
          scope_kind: string
        }
        ComputedFields: never
        Insert: {
          approved_by: string
          budget_revision: string
          changed_at?: string
          id?: number
          new_cap_count?: number | null
          new_cap_microusd?: number | null
          old_cap_count?: number | null
          old_cap_microusd?: number | null
          period: string
          reason: string
          scope_key: string
          scope_kind: string
        }
        Update: {
          approved_by?: string
          budget_revision?: string
          changed_at?: string
          id?: number
          new_cap_count?: number | null
          new_cap_microusd?: number | null
          old_cap_count?: number | null
          old_cap_microusd?: number | null
          period?: string
          reason?: string
          scope_key?: string
          scope_kind?: string
        }
        Relationships: []
      }
      autospy_rollout_controls: {
        Row: {
          changed_at: string
          changed_by: string | null
          emergency_stop: boolean
          environment: string
          id: boolean
          release_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          emergency_stop?: boolean
          environment: string
          id?: boolean
          release_enabled?: boolean
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          emergency_stop?: boolean
          environment?: string
          id?: boolean
          release_enabled?: boolean
        }
        Relationships: []
      }
      autospy_rollout_cycle: {
        Row: {
          created_at: string
          cycle_id: string
          lease_until: string | null
          updated_at: string
          worker: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          cycle_id: string
          lease_until?: string | null
          updated_at?: string
          worker?: string | null
        }
        Update: {
          created_at?: string
          cycle_id?: string
          lease_until?: string | null
          updated_at?: string
          worker?: string | null
        }
        Relationships: []
      }
      autospy_rollout_cycle_step: {
        Row: {
          attempts: number
          cycle_id: string
          error: string | null
          output: Json | null
          status: string
          step: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts: number
          cycle_id: string
          error?: string | null
          output?: Json | null
          status: string
          step: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          cycle_id?: string
          error?: string | null
          output?: Json | null
          status?: string
          step?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_rollout_cycle_step_cycle_id_fkey"
            columns: ["cycle_id"]
            isOneToOne: false
            referencedRelation: "autospy_rollout_cycle"
            referencedColumns: ["cycle_id"]
          },
        ]
      }
      autospy_rollout_ledger: {
        Row: {
          caller: string
          category: string
          created_at: string
          endpoint: string
          environment: string
          priority: string
          product: string
          reason: string | null
          request_id: string
          reserved_microusd: number
          rooftop_id: string
          run_id: string
          settled_microusd: number | null
          state: string
          tenant_id: string
          units: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          caller: string
          category: string
          created_at?: string
          endpoint: string
          environment: string
          priority: string
          product: string
          reason?: string | null
          request_id: string
          reserved_microusd: number
          rooftop_id: string
          run_id: string
          settled_microusd?: number | null
          state: string
          tenant_id: string
          units: number
          updated_at?: string
        }
        Update: {
          caller?: string
          category?: string
          created_at?: string
          endpoint?: string
          environment?: string
          priority?: string
          product?: string
          reason?: string | null
          request_id?: string
          reserved_microusd?: number
          rooftop_id?: string
          run_id?: string
          settled_microusd?: number | null
          state?: string
          tenant_id?: string
          units?: number
          updated_at?: string
        }
        Relationships: []
      }
      autospy_rollout_rate: {
        Row: {
          approved_at: string
          approved_by: string
          basis: string
          contract_ref: string
          endpoint: string
          max_units_per_request: number
          microusd_per_unit: number
        }
        ComputedFields: never
        Insert: {
          approved_at: string
          approved_by: string
          basis: string
          contract_ref: string
          endpoint: string
          max_units_per_request: number
          microusd_per_unit: number
        }
        Update: {
          approved_at?: string
          approved_by?: string
          basis?: string
          contract_ref?: string
          endpoint?: string
          max_units_per_request?: number
          microusd_per_unit?: number
        }
        Relationships: []
      }
      autospy_rollout_snapshot: {
        Row: {
          body: NonNullable<Json>
          business_date: string
          created_at: string
          cycle_id: string
          rooftop_id: string
          snapshot_id: string
        }
        ComputedFields: never
        Insert: {
          body: NonNullable<Json>
          business_date: string
          created_at?: string
          cycle_id: string
          rooftop_id: string
          snapshot_id: string
        }
        Update: {
          body?: NonNullable<Json>
          business_date?: string
          created_at?: string
          cycle_id?: string
          rooftop_id?: string
          snapshot_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_rollout_snapshot_cycle_id_fkey"
            columns: ["cycle_id"]
            isOneToOne: false
            referencedRelation: "autospy_rollout_cycle"
            referencedColumns: ["cycle_id"]
          },
        ]
      }
      autospy_rooftop_competitor_capacity: {
        Row: {
          override_allowance: number | null
          reason: string
          rooftop_id: string
          tenant_id: string
          tier_code: string
          updated_at: string
          updated_by: string
          version: number
        }
        ComputedFields: never
        Insert: {
          override_allowance?: number | null
          reason: string
          rooftop_id: string
          tenant_id: string
          tier_code: string
          updated_at?: string
          updated_by: string
          version?: number
        }
        Update: {
          override_allowance?: number | null
          reason?: string
          rooftop_id?: string
          tenant_id?: string
          tier_code?: string
          updated_at?: string
          updated_by?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "autospy_rooftop_competitor_capacity_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_rooftop_competitor_capacity_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_rooftop_competitor_capacity_tier_code_fkey"
            columns: ["tier_code"]
            isOneToOne: false
            referencedRelation: "autospy_competitor_tiers"
            referencedColumns: ["code"]
          },
        ]
      }
      autospy_studio_access_log: {
        Row: {
          allowed: boolean
          at: string
          id: number
          link_id: string | null
          reason: string
        }
        ComputedFields: never
        Insert: {
          allowed: boolean
          at?: string
          id?: never
          link_id?: string | null
          reason: string
        }
        Update: {
          allowed?: boolean
          at?: string
          id?: never
          link_id?: string | null
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_studio_access_log_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "autospy_studio_links"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_studio_links: {
        Row: {
          created_at: string
          created_by: string | null
          demo_id: string
          expires_at: string
          id: string
          label: string
          revoked_at: string | null
          revoked_by: string | null
          snapshot_id: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          demo_id: string
          expires_at: string
          id?: string
          label?: string
          revoked_at?: string | null
          revoked_by?: string | null
          snapshot_id: string
          token_hash: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          demo_id?: string
          expires_at?: string
          id?: string
          label?: string
          revoked_at?: string | null
          revoked_by?: string | null
          snapshot_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_studio_links_snapshot_id_fkey"
            columns: ["snapshot_id"]
            isOneToOne: false
            referencedRelation: "autospy_studio_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_studio_snapshots: {
        Row: {
          body: NonNullable<Json>
          created_at: string
          created_by: string | null
          fingerprint: string
          id: string
        }
        ComputedFields: never
        Insert: {
          body: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          fingerprint: string
          id: string
        }
        Update: {
          body?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          fingerprint?: string
          id?: string
        }
        Relationships: []
      }
      autospy_territories: {
        Row: {
          boundary_version: number
          created_at: string
          created_by: string | null
          id: string
          name: string
          oem: string
          quote_note: string | null
          rule: string
          status: string
          term_note: string | null
        }
        ComputedFields: never
        Insert: {
          boundary_version: number
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          oem: string
          quote_note?: string | null
          rule?: string
          status?: string
          term_note?: string | null
        }
        Update: {
          boundary_version?: number
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          oem?: string
          quote_note?: string | null
          rule?: string
          status?: string
          term_note?: string | null
        }
        Relationships: []
      }
      autospy_territory_allocations: {
        Row: {
          contract_ref: string | null
          created_at: string
          effective_at: string | null
          expires_at: string | null
          hold_expires_at: string | null
          id: string
          oem: string
          requested_by: string | null
          rooftop_ids: string[]
          status: string
          tenant_id: string
          territory_id: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          contract_ref?: string | null
          created_at?: string
          effective_at?: string | null
          expires_at?: string | null
          hold_expires_at?: string | null
          id?: string
          oem: string
          requested_by?: string | null
          rooftop_ids: string[]
          status: string
          tenant_id: string
          territory_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          contract_ref?: string | null
          created_at?: string
          effective_at?: string | null
          expires_at?: string | null
          hold_expires_at?: string | null
          id?: string
          oem?: string
          requested_by?: string | null
          rooftop_ids?: string[]
          status?: string
          tenant_id?: string
          territory_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "autospy_territory_allocations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_territory_allocations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_territory_allocations_territory_id_fkey"
            columns: ["territory_id"]
            isOneToOne: false
            referencedRelation: "autospy_territories"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_territory_claims: {
        Row: {
          allocation_id: string
          oem: string
          zip: string
        }
        ComputedFields: never
        Insert: {
          allocation_id: string
          oem: string
          zip: string
        }
        Update: {
          allocation_id?: string
          oem?: string
          zip?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_territory_claims_allocation_id_fkey"
            columns: ["allocation_id"]
            isOneToOne: false
            referencedRelation: "autospy_territory_allocations"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_territory_zips: {
        Row: {
          territory_id: string
          zip: string
        }
        ComputedFields: never
        Insert: {
          territory_id: string
          zip: string
        }
        Update: {
          territory_id?: string
          zip?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_territory_zips_territory_id_fkey"
            columns: ["territory_id"]
            isOneToOne: false
            referencedRelation: "autospy_territories"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_v2_budget: {
        Row: {
          enabled: boolean
          limit_microusd: number
          month_start: string
          reserved_microusd: number
          rooftop_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          limit_microusd: number
          month_start: string
          reserved_microusd?: number
          rooftop_id: string
          tenant_id: string
        }
        Update: {
          enabled?: boolean
          limit_microusd?: number
          month_start?: string
          reserved_microusd?: number
          rooftop_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_v2_budget_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_v2_budget_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_v2_daily_claim: {
        Row: {
          claim_id: string
          contract_ref: string
          created_at: string
          dealer_id: string
          run_day: string
          scope_snapshot: Json | null
          watchlist_id: string
        }
        ComputedFields: never
        Insert: {
          claim_id: string
          contract_ref: string
          created_at?: string
          dealer_id: string
          run_day: string
          scope_snapshot?: Json | null
          watchlist_id: string
        }
        Update: {
          claim_id?: string
          contract_ref?: string
          created_at?: string
          dealer_id?: string
          run_day?: string
          scope_snapshot?: Json | null
          watchlist_id?: string
        }
        Relationships: []
      }
      autospy_v2_factory_cache: {
        Row: {
          build_code: string
          contract_ref: string
          decoder_revision: string
          expires_at: string
          option_codes: string[]
          provider: string
          verified_at: string
          version: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          build_code: string
          contract_ref: string
          decoder_revision: string
          expires_at: string
          option_codes: string[]
          provider: string
          verified_at: string
          version: string
          vin: string
        }
        Update: {
          build_code?: string
          contract_ref?: string
          decoder_revision?: string
          expires_at?: string
          option_codes?: string[]
          provider?: string
          verified_at?: string
          version?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_v2_factory_cache_provider_fkey"
            columns: ["provider"]
            isOneToOne: false
            referencedRelation: "autospy_v2_license"
            referencedColumns: ["provider"]
          },
        ]
      }
      autospy_v2_license: {
        Row: {
          contract_ref: string
          provider: string
          retention_seconds: number
          shared_cache_allowed: boolean
          valid_until: string
        }
        ComputedFields: never
        Insert: {
          contract_ref: string
          provider: string
          retention_seconds: number
          shared_cache_allowed?: boolean
          valid_until: string
        }
        Update: {
          contract_ref?: string
          provider?: string
          retention_seconds?: number
          shared_cache_allowed?: boolean
          valid_until?: string
        }
        Relationships: []
      }
      autospy_v2_oem_runtime_certification_candidate: {
        Row: {
          certified_at: string
          certified_by: string
          contract_ref: string
          decoder_revision: string
          evidence_manifest_sha256: string
          expected_match_vins: number
          expected_mismatch_vins: number
          expires_at: string
          id: string
          oem: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
        }
        ComputedFields: never
        Insert: {
          certified_at: string
          certified_by: string
          contract_ref: string
          decoder_revision: string
          evidence_manifest_sha256: string
          expected_match_vins: number
          expected_mismatch_vins: number
          expires_at: string
          id?: string
          oem: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
        }
        Update: {
          certified_at?: string
          certified_by?: string
          contract_ref?: string
          decoder_revision?: string
          evidence_manifest_sha256?: string
          expected_match_vins?: number
          expected_mismatch_vins?: number
          expires_at?: string
          id?: string
          oem?: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
        }
        Relationships: []
      }
      autospy_v2_run_observations: {
        Row: {
          observation_id: string
          run_key: string
        }
        ComputedFields: never
        Insert: {
          observation_id: string
          run_key: string
        }
        Update: {
          observation_id?: string
          run_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_v2_run_observations_observation_id_fkey"
            columns: ["observation_id"]
            isOneToOne: false
            referencedRelation: "autospy_observations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_v2_run_observations_run_key_fkey"
            columns: ["run_key"]
            isOneToOne: false
            referencedRelation: "autospy_collection_runs"
            referencedColumns: ["run_key"]
          },
        ]
      }
      autospy_v2_shared_allocation: {
        Row: {
          month_start: string
          request_id: string
          reserved_microusd: number
          rooftop_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          month_start: string
          request_id: string
          reserved_microusd: number
          rooftop_id: string
          tenant_id: string
        }
        Update: {
          month_start?: string
          request_id?: string
          reserved_microusd?: number
          rooftop_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_v2_shared_allocation_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "autospy_v2_shared_request"
            referencedColumns: ["request_id"]
          },
          {
            foreignKeyName: "autospy_v2_shared_allocation_tenant_id_rooftop_id_month_st_fkey"
            columns: ["tenant_id", "rooftop_id", "month_start"]
            isOneToOne: false
            referencedRelation: "autospy_v2_budget"
            referencedColumns: ["tenant_id", "rooftop_id", "month_start"]
          },
        ]
      }
      autospy_v2_shared_request: {
        Row: {
          created_at: string
          operation: string
          request_id: string
          total_microusd: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          operation: string
          request_id: string
          total_microusd: number
        }
        Update: {
          created_at?: string
          operation?: string
          request_id?: string
          total_microusd?: number
        }
        Relationships: []
      }
      autospy_v2_usage: {
        Row: {
          created_at: string
          month_start: string
          operation: string
          request_id: string
          reserved_microusd: number
          rooftop_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          month_start: string
          operation: string
          request_id: string
          reserved_microusd: number
          rooftop_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          month_start?: string
          operation?: string
          request_id?: string
          reserved_microusd?: number
          rooftop_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_v2_usage_tenant_id_rooftop_id_month_start_fkey"
            columns: ["tenant_id", "rooftop_id", "month_start"]
            isOneToOne: false
            referencedRelation: "autospy_v2_budget"
            referencedColumns: ["tenant_id", "rooftop_id", "month_start"]
          },
        ]
      }
      autospy_vin_enrichment_claim: {
        Row: {
          claim_id: string
          claimed_at: string
          expires_at: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          claim_id: string
          claimed_at?: string
          expires_at: string
          vin: string
        }
        Update: {
          claim_id?: string
          claimed_at?: string
          expires_at?: string
          vin?: string
        }
        Relationships: []
      }
      autospy_vin_registry: {
        Row: {
          base_msrp_cents: number | null
          body: string | null
          completeness: string
          conflicts: string[]
          decoder_revision: string | null
          destination_cents: number | null
          drivetrain: string | null
          engine: string | null
          exterior_color: string | null
          factory_accessories: string[] | null
          field_sources: NonNullable<Json>
          installed_equipment: string[] | null
          interior_color: string | null
          make: string | null
          model: string | null
          model_year: number | null
          oem_version: string | null
          option_codes: string[] | null
          option_msrp_cents: number | null
          package_codes: string[] | null
          retain_until: string | null
          reuse_scope: string[]
          standard_equipment: string[] | null
          total_msrp_cents: number | null
          transmission: string | null
          trim_name: string | null
          updated_at: string
          verified_at: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          base_msrp_cents?: number | null
          body?: string | null
          completeness: string
          conflicts?: string[]
          decoder_revision?: string | null
          destination_cents?: number | null
          drivetrain?: string | null
          engine?: string | null
          exterior_color?: string | null
          factory_accessories?: string[] | null
          field_sources?: NonNullable<Json>
          installed_equipment?: string[] | null
          interior_color?: string | null
          make?: string | null
          model?: string | null
          model_year?: number | null
          oem_version?: string | null
          option_codes?: string[] | null
          option_msrp_cents?: number | null
          package_codes?: string[] | null
          retain_until?: string | null
          reuse_scope: string[]
          standard_equipment?: string[] | null
          total_msrp_cents?: number | null
          transmission?: string | null
          trim_name?: string | null
          updated_at?: string
          verified_at: string
          vin: string
        }
        Update: {
          base_msrp_cents?: number | null
          body?: string | null
          completeness?: string
          conflicts?: string[]
          decoder_revision?: string | null
          destination_cents?: number | null
          drivetrain?: string | null
          engine?: string | null
          exterior_color?: string | null
          factory_accessories?: string[] | null
          field_sources?: NonNullable<Json>
          installed_equipment?: string[] | null
          interior_color?: string | null
          make?: string | null
          model?: string | null
          model_year?: number | null
          oem_version?: string | null
          option_codes?: string[] | null
          option_msrp_cents?: number | null
          package_codes?: string[] | null
          retain_until?: string | null
          reuse_scope?: string[]
          standard_equipment?: string[] | null
          total_msrp_cents?: number | null
          transmission?: string | null
          trim_name?: string | null
          updated_at?: string
          verified_at?: string
          vin?: string
        }
        Relationships: []
      }
      autospy_watchlist_members: {
        Row: {
          added_at: string
          added_by: string | null
          baseline_at: string | null
          changed_at: string
          collection_scope_revision: string
          dealer_id: string
          state: string
          watchlist_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          added_by?: string | null
          baseline_at?: string | null
          changed_at?: string
          collection_scope_revision?: string
          dealer_id: string
          state?: string
          watchlist_id: string
        }
        Update: {
          added_at?: string
          added_by?: string | null
          baseline_at?: string | null
          changed_at?: string
          collection_scope_revision?: string
          dealer_id?: string
          state?: string
          watchlist_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "autospy_watchlist_members_dealer_id_fkey"
            columns: ["dealer_id"]
            isOneToOne: false
            referencedRelation: "autospy_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_watchlist_members_watchlist_id_fkey"
            columns: ["watchlist_id"]
            isOneToOne: false
            referencedRelation: "autospy_watchlists"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_watchlists: {
        Row: {
          activated_at: string | null
          activated_by: string | null
          collection_scope_revision: string
          created_at: string
          hide_own_group: boolean
          id: string
          oem: string
          origin_kind: string
          origin_zip: string | null
          radius_miles: number
          rooftop_id: string
          same_brand_only: boolean
          settings: NonNullable<Json>
          status: string
          tenant_id: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          activated_by?: string | null
          collection_scope_revision?: string
          created_at?: string
          hide_own_group?: boolean
          id?: string
          oem: string
          origin_kind?: string
          origin_zip?: string | null
          radius_miles?: number
          rooftop_id: string
          same_brand_only?: boolean
          settings?: NonNullable<Json>
          status?: string
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          activated_at?: string | null
          activated_by?: string | null
          collection_scope_revision?: string
          created_at?: string
          hide_own_group?: boolean
          id?: string
          oem?: string
          origin_kind?: string
          origin_zip?: string | null
          radius_miles?: number
          rooftop_id?: string
          same_brand_only?: boolean
          settings?: NonNullable<Json>
          status?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "autospy_watchlists_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "autospy_watchlists_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      autospy_zip_centroids: {
        Row: {
          lat: number
          lng: number
          zip: string
        }
        ComputedFields: never
        Insert: {
          lat: number
          lng: number
          zip: string
        }
        Update: {
          lat?: number
          lng?: number
          zip?: string
        }
        Relationships: []
      }
      billing_events: {
        Row: {
          created_at: string
          error: string | null
          event_type: string
          id: string
          payload: NonNullable<Json>
          processed_at: string | null
          stripe_event_id: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          event_type: string
          id?: string
          payload: NonNullable<Json>
          processed_at?: string | null
          stripe_event_id?: string | null
          tenant_id?: string | null
        }
        Update: {
          created_at?: string
          error?: string | null
          event_type?: string
          id?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          stripe_event_id?: string | null
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "billing_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      bulk_feed_contracts: {
        Row: {
          compression: string
          contract_evidence: string | null
          contract_verified_at: string | null
          contract_verified_by: string | null
          contracted: boolean
          customer_display: string
          data_refresh_cadence: string | null
          delivery_method: string
          delivery_scope: string
          enabled: boolean
          feed_key: string
          format: string
          label: string
          max_bytes: number
          max_row_drop_pct: number
          max_rows: number
          provider: string
          replay_rights: string
          retention_days: number | null
          sharing_rights: string
          storage_rights: string
          updated_at: string
          updated_by: string | null
          webhook_secret_ref: string | null
        }
        ComputedFields: never
        Insert: {
          compression?: string
          contract_evidence?: string | null
          contract_verified_at?: string | null
          contract_verified_by?: string | null
          contracted?: boolean
          customer_display?: string
          data_refresh_cadence?: string | null
          delivery_method: string
          delivery_scope?: string
          enabled?: boolean
          feed_key: string
          format: string
          label: string
          max_bytes?: number
          max_row_drop_pct?: number
          max_rows?: number
          provider?: string
          replay_rights?: string
          retention_days?: number | null
          sharing_rights?: string
          storage_rights?: string
          updated_at?: string
          updated_by?: string | null
          webhook_secret_ref?: string | null
        }
        Update: {
          compression?: string
          contract_evidence?: string | null
          contract_verified_at?: string | null
          contract_verified_by?: string | null
          contracted?: boolean
          customer_display?: string
          data_refresh_cadence?: string | null
          delivery_method?: string
          delivery_scope?: string
          enabled?: boolean
          feed_key?: string
          format?: string
          label?: string
          max_bytes?: number
          max_row_drop_pct?: number
          max_rows?: number
          provider?: string
          replay_rights?: string
          retention_days?: number | null
          sharing_rights?: string
          storage_rights?: string
          updated_at?: string
          updated_by?: string | null
          webhook_secret_ref?: string | null
        }
        Relationships: []
      }
      bulk_feed_deliveries: {
        Row: {
          completed_at: string | null
          completion_evidence: string
          completion_evidence_ref: string | null
          created_at: string
          data_as_of: string | null
          delivery_key: string
          enriched_at: string | null
          environment: string
          error: string | null
          expected_at: string | null
          expected_parts: number | null
          expected_row_count: number | null
          feed_key: string
          id: string
          imported_at: string | null
          invalid_rows: number | null
          received_at: string | null
          replay_of: string | null
          replay_reason: string | null
          row_count: number | null
          schema_version: string | null
          scope: string
          status: string
          valid_rows: number | null
          validated_at: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          completion_evidence?: string
          completion_evidence_ref?: string | null
          created_at?: string
          data_as_of?: string | null
          delivery_key: string
          enriched_at?: string | null
          environment: string
          error?: string | null
          expected_at?: string | null
          expected_parts?: number | null
          expected_row_count?: number | null
          feed_key: string
          id?: string
          imported_at?: string | null
          invalid_rows?: number | null
          received_at?: string | null
          replay_of?: string | null
          replay_reason?: string | null
          row_count?: number | null
          schema_version?: string | null
          scope: string
          status?: string
          valid_rows?: number | null
          validated_at?: string | null
        }
        Update: {
          completed_at?: string | null
          completion_evidence?: string
          completion_evidence_ref?: string | null
          created_at?: string
          data_as_of?: string | null
          delivery_key?: string
          enriched_at?: string | null
          environment?: string
          error?: string | null
          expected_at?: string | null
          expected_parts?: number | null
          expected_row_count?: number | null
          feed_key?: string
          id?: string
          imported_at?: string | null
          invalid_rows?: number | null
          received_at?: string | null
          replay_of?: string | null
          replay_reason?: string | null
          row_count?: number | null
          schema_version?: string | null
          scope?: string
          status?: string
          valid_rows?: number | null
          validated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bulk_feed_deliveries_feed_key_fkey"
            columns: ["feed_key"]
            isOneToOne: false
            referencedRelation: "bulk_feed_contracts"
            referencedColumns: ["feed_key"]
          },
          {
            foreignKeyName: "bulk_feed_deliveries_replay_of_fkey"
            columns: ["replay_of"]
            isOneToOne: false
            referencedRelation: "bulk_feed_deliveries"
            referencedColumns: ["id"]
          },
        ]
      }
      bulk_feed_delivery_parts: {
        Row: {
          actual_checksum: string | null
          delivery_id: string
          downloaded_at: string | null
          expected_checksum: string | null
          integrity: string
          part_no: number
          path: string
          received_at: string
          row_count: number | null
          size_bytes: number | null
          storage_ref: string | null
        }
        ComputedFields: never
        Insert: {
          actual_checksum?: string | null
          delivery_id: string
          downloaded_at?: string | null
          expected_checksum?: string | null
          integrity?: string
          part_no: number
          path: string
          received_at?: string
          row_count?: number | null
          size_bytes?: number | null
          storage_ref?: string | null
        }
        Update: {
          actual_checksum?: string | null
          delivery_id?: string
          downloaded_at?: string | null
          expected_checksum?: string | null
          integrity?: string
          part_no?: number
          path?: string
          received_at?: string
          row_count?: number | null
          size_bytes?: number | null
          storage_ref?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bulk_feed_delivery_parts_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "bulk_feed_deliveries"
            referencedColumns: ["id"]
          },
        ]
      }
      bulk_feed_exceptions: {
        Row: {
          delivery_id: string | null
          detail: string | null
          feed_key: string | null
          id: number
          kind: string
          opened_at: string
          resolution: string | null
          resolved_at: string | null
          resolved_by: string | null
          severity: string
        }
        ComputedFields: never
        Insert: {
          delivery_id?: string | null
          detail?: string | null
          feed_key?: string | null
          id?: number
          kind: string
          opened_at?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
        }
        Update: {
          delivery_id?: string | null
          detail?: string | null
          feed_key?: string | null
          id?: number
          kind?: string
          opened_at?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
        }
        Relationships: [
          {
            foreignKeyName: "bulk_feed_exceptions_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "bulk_feed_deliveries"
            referencedColumns: ["id"]
          },
        ]
      }
      bulk_feed_schema_versions: {
        Row: {
          announced_at: string | null
          deprecated_fields: string[]
          effective_at: string | null
          feed_key: string
          fields: NonNullable<Json>
          notes: string | null
          release_kind: string
          status: string
          validated_at: string | null
          validated_by: string | null
          validation_deadline: string | null
          version: string
        }
        ComputedFields: never
        Insert: {
          announced_at?: string | null
          deprecated_fields?: string[]
          effective_at?: string | null
          feed_key: string
          fields?: NonNullable<Json>
          notes?: string | null
          release_kind?: string
          status?: string
          validated_at?: string | null
          validated_by?: string | null
          validation_deadline?: string | null
          version: string
        }
        Update: {
          announced_at?: string | null
          deprecated_fields?: string[]
          effective_at?: string | null
          feed_key?: string
          fields?: NonNullable<Json>
          notes?: string | null
          release_kind?: string
          status?: string
          validated_at?: string | null
          validated_by?: string | null
          validation_deadline?: string | null
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "bulk_feed_schema_versions_feed_key_fkey"
            columns: ["feed_key"]
            isOneToOne: false
            referencedRelation: "bulk_feed_contracts"
            referencedColumns: ["feed_key"]
          },
        ]
      }
      compliance_form_templates: {
        Row: {
          content_hash: string
          created_at: string
          effective_from: string
          file_path: string
          id: string
          legal_source: string
          notes: string | null
          retired_at: string | null
          template_key: string
          version: string
        }
        ComputedFields: never
        Insert: {
          content_hash: string
          created_at?: string
          effective_from: string
          file_path: string
          id?: string
          legal_source: string
          notes?: string | null
          retired_at?: string | null
          template_key: string
          version: string
        }
        Update: {
          content_hash?: string
          created_at?: string
          effective_from?: string
          file_path?: string
          id?: string
          legal_source?: string
          notes?: string | null
          retired_at?: string | null
          template_key?: string
          version?: string
        }
        Relationships: []
      }
      compliance_issue_owner_history: {
        Row: {
          changed_at: string
          changed_by: string
          id: string
          issue_key: string
          owner_user_id: string | null
          previous_owner_user_id: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by: string
          id?: string
          issue_key: string
          owner_user_id?: string | null
          previous_owner_user_id?: string | null
          tenant_id: string
        }
        Update: {
          changed_at?: string
          changed_by?: string
          id?: string
          issue_key?: string
          owner_user_id?: string | null
          previous_owner_user_id?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_issue_owner_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_issue_owner_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_issue_owners: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          created_at: string
          id: string
          issue_key: string
          owner_user_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          created_at?: string
          id?: string
          issue_key: string
          owner_user_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          created_at?: string
          id?: string
          issue_key?: string
          owner_user_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_issue_owners_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_issue_owners_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      consent_item_events: {
        Row: {
          addendum_id: string | null
          deal_version_id: string
          decided_at: string
          decision: string
          disclosure_version: string | null
          id: string
          item_id: string
          item_name: string | null
          item_terms: NonNullable<Json>
          item_terms_hash: string
          server_observed_ip: string | null
          signer_type: string
          signing_id: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          addendum_id?: string | null
          deal_version_id: string
          decided_at?: string
          decision: string
          disclosure_version?: string | null
          id?: string
          item_id: string
          item_name?: string | null
          item_terms: NonNullable<Json>
          item_terms_hash: string
          server_observed_ip?: string | null
          signer_type: string
          signing_id?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          addendum_id?: string | null
          deal_version_id?: string
          decided_at?: string
          decision?: string
          disclosure_version?: string | null
          id?: string
          item_id?: string
          item_name?: string | null
          item_terms?: NonNullable<Json>
          item_terms_hash?: string
          server_observed_ip?: string | null
          signer_type?: string
          signing_id?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "consent_item_events_deal_version_id_fkey"
            columns: ["deal_version_id"]
            isOneToOne: false
            referencedRelation: "deal_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      ct_mvp_certification_runs: {
        Row: {
          certified_at: string
          checks: NonNullable<Json>
          created_at: string
          id: string
          lifecycle_audit: NonNullable<Json>
          ready: boolean
          required_document_keys: string[]
          rule_output: NonNullable<Json>
          signature_validation: NonNullable<Json>
          source: string
          stock: string | null
          tenant_id: string
          vehicle_id: string | null
          vehicle_title: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          certified_at?: string
          checks?: NonNullable<Json>
          created_at?: string
          id?: string
          lifecycle_audit?: NonNullable<Json>
          ready?: boolean
          required_document_keys?: string[]
          rule_output?: NonNullable<Json>
          signature_validation?: NonNullable<Json>
          source?: string
          stock?: string | null
          tenant_id: string
          vehicle_id?: string | null
          vehicle_title?: string | null
          vin?: string | null
        }
        Update: {
          certified_at?: string
          checks?: NonNullable<Json>
          created_at?: string
          id?: string
          lifecycle_audit?: NonNullable<Json>
          ready?: boolean
          required_document_keys?: string[]
          rule_output?: NonNullable<Json>
          signature_validation?: NonNullable<Json>
          source?: string
          stock?: string | null
          tenant_id?: string
          vehicle_id?: string | null
          vehicle_title?: string | null
          vin?: string | null
        }
        Relationships: []
      }
      ct_mvp_compliance_digest_outbox: {
        Row: {
          channel: string
          created_at: string
          digest: NonNullable<Json>
          error: string | null
          id: string
          recipient_email: string | null
          sent_at: string | null
          status: string
          subject: string
          summary_text: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          channel?: string
          created_at?: string
          digest?: NonNullable<Json>
          error?: string | null
          id?: string
          recipient_email?: string | null
          sent_at?: string | null
          status?: string
          subject: string
          summary_text: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          channel?: string
          created_at?: string
          digest?: NonNullable<Json>
          error?: string | null
          id?: string
          recipient_email?: string | null
          sent_at?: string | null
          status?: string
          subject?: string
          summary_text?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      customer_engagement_events: {
        Row: {
          browser: string | null
          city: string | null
          country: string | null
          created_at: string
          device_type: string | null
          document_id: string | null
          document_title: string | null
          document_type: string | null
          event_type: string
          id: string
          ip_address: unknown
          landing_url: string | null
          metadata: NonNullable<Json>
          occurred_at: string
          os: string | null
          packet_id: string | null
          qr_token: string | null
          referrer: string | null
          region: string | null
          session_id: string
          source: string
          stock: string | null
          store_id: string | null
          surface: string
          tenant_id: string | null
          user_agent: string | null
          vehicle_id: string | null
          vin: string | null
          visitor_id: string | null
        }
        ComputedFields: never
        Insert: {
          browser?: string | null
          city?: string | null
          country?: string | null
          created_at?: string
          device_type?: string | null
          document_id?: string | null
          document_title?: string | null
          document_type?: string | null
          event_type: string
          id?: string
          ip_address?: unknown
          landing_url?: string | null
          metadata?: NonNullable<Json>
          occurred_at?: string
          os?: string | null
          packet_id?: string | null
          qr_token?: string | null
          referrer?: string | null
          region?: string | null
          session_id: string
          source?: string
          stock?: string | null
          store_id?: string | null
          surface?: string
          tenant_id?: string | null
          user_agent?: string | null
          vehicle_id?: string | null
          vin?: string | null
          visitor_id?: string | null
        }
        Update: {
          browser?: string | null
          city?: string | null
          country?: string | null
          created_at?: string
          device_type?: string | null
          document_id?: string | null
          document_title?: string | null
          document_type?: string | null
          event_type?: string
          id?: string
          ip_address?: unknown
          landing_url?: string | null
          metadata?: NonNullable<Json>
          occurred_at?: string
          os?: string | null
          packet_id?: string | null
          qr_token?: string | null
          referrer?: string | null
          region?: string | null
          session_id?: string
          source?: string
          stock?: string | null
          store_id?: string | null
          surface?: string
          tenant_id?: string | null
          user_agent?: string | null
          vehicle_id?: string | null
          vin?: string | null
          visitor_id?: string | null
        }
        Relationships: []
      }
      deal_fi_records: {
        Row: {
          addendum_id: string
          created_at: string
          details: NonNullable<Json>
          details_hash: string
          id: string
          kind: string
          recorded_by: string | null
          signer_type: string | null
          tenant_id: string
          vehicle_instance_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          addendum_id: string
          created_at?: string
          details: NonNullable<Json>
          details_hash: string
          id?: string
          kind: string
          recorded_by?: string | null
          signer_type?: string | null
          tenant_id: string
          vehicle_instance_id?: string | null
          vin: string
        }
        Update: {
          addendum_id?: string
          created_at?: string
          details?: NonNullable<Json>
          details_hash?: string
          id?: string
          kind?: string
          recorded_by?: string | null
          signer_type?: string | null
          tenant_id?: string
          vehicle_instance_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "deal_fi_records_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "addendums"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deal_fi_records_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "deal_reconsent_required"
            referencedColumns: ["addendum_id"]
          },
        ]
      }
      deal_price_reconciliation_approvals: {
        Row: {
          addendum_id: string
          approved_by: string
          approver_role: string
          created_at: string
          id: string
          reason: string
          reconciliation_id: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          addendum_id: string
          approved_by: string
          approver_role: string
          created_at?: string
          id?: string
          reason: string
          reconciliation_id: string
          tenant_id: string
          vin: string
        }
        Update: {
          addendum_id?: string
          approved_by?: string
          approver_role?: string
          created_at?: string
          id?: string
          reason?: string
          reconciliation_id?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "deal_price_reconciliation_approvals_reconciliation_id_fkey"
            columns: ["reconciliation_id"]
            isOneToOne: true
            referencedRelation: "deal_price_reconciliations"
            referencedColumns: ["id"]
          },
        ]
      }
      deal_price_reconciliations: {
        Row: {
          addendum_id: string
          advertised_cents: number | null
          advertised_price_id: string | null
          agreed_cents: number
          blocks_finalization: boolean
          created_at: string
          difference_cents: number | null
          evidence_basis: string
          evidence_captured_at: string | null
          feed_reference_cents: number | null
          id: string
          mandatory_charges: NonNullable<Json>
          mandatory_charges_cents: number
          outcome: string
          reason: string | null
          recorded_by: string | null
          tenant_id: string
          vehicle_instance_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          addendum_id: string
          advertised_cents?: number | null
          advertised_price_id?: string | null
          agreed_cents: number
          blocks_finalization: boolean
          created_at?: string
          difference_cents?: number | null
          evidence_basis: string
          evidence_captured_at?: string | null
          feed_reference_cents?: number | null
          id?: string
          mandatory_charges?: NonNullable<Json>
          mandatory_charges_cents?: number
          outcome: string
          reason?: string | null
          recorded_by?: string | null
          tenant_id: string
          vehicle_instance_id?: string | null
          vin: string
        }
        Update: {
          addendum_id?: string
          advertised_cents?: number | null
          advertised_price_id?: string | null
          agreed_cents?: number
          blocks_finalization?: boolean
          created_at?: string
          difference_cents?: number | null
          evidence_basis?: string
          evidence_captured_at?: string | null
          feed_reference_cents?: number | null
          id?: string
          mandatory_charges?: NonNullable<Json>
          mandatory_charges_cents?: number
          outcome?: string
          reason?: string | null
          recorded_by?: string | null
          tenant_id?: string
          vehicle_instance_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "deal_price_reconciliations_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "addendums"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deal_price_reconciliations_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "deal_reconsent_required"
            referencedColumns: ["addendum_id"]
          },
          {
            foreignKeyName: "deal_price_reconciliations_advertised_price_id_fkey"
            columns: ["advertised_price_id"]
            isOneToOne: false
            referencedRelation: "advertised_prices"
            referencedColumns: ["id"]
          },
        ]
      }
      deal_signing_tokens: {
        Row: {
          content_hash: string | null
          created_at: string
          created_by: string | null
          customer_ip: string | null
          esign_consent: Json | null
          expires_at: string
          id: string
          revoked_at: string | null
          signed_at: string | null
          signed_payload: Json | null
          status: string
          tenant_id: string | null
          token: string
          updated_at: string
          user_agent: string | null
          vehicle_file_id: string
          vehicle_payload: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          customer_ip?: string | null
          esign_consent?: Json | null
          expires_at?: string
          id?: string
          revoked_at?: string | null
          signed_at?: string | null
          signed_payload?: Json | null
          status?: string
          tenant_id?: string | null
          token: string
          updated_at?: string
          user_agent?: string | null
          vehicle_file_id: string
          vehicle_payload?: NonNullable<Json>
        }
        Update: {
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          customer_ip?: string | null
          esign_consent?: Json | null
          expires_at?: string
          id?: string
          revoked_at?: string | null
          signed_at?: string | null
          signed_payload?: Json | null
          status?: string
          tenant_id?: string | null
          token?: string
          updated_at?: string
          user_agent?: string | null
          vehicle_file_id?: string
          vehicle_payload?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "deal_signing_tokens_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deal_signing_tokens_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      deal_versions: {
        Row: {
          addendum_id: string | null
          created_at: string
          created_by: string | null
          id: string
          lineage_root_id: string
          tenant_id: string
          terms: NonNullable<Json>
          terms_hash: string
          vehicle_instance_id: string | null
          version_no: number
          vin: string
        }
        ComputedFields: never
        Insert: {
          addendum_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          lineage_root_id: string
          tenant_id: string
          terms: NonNullable<Json>
          terms_hash: string
          vehicle_instance_id?: string | null
          version_no: number
          vin: string
        }
        Update: {
          addendum_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          lineage_root_id?: string
          tenant_id?: string
          terms?: NonNullable<Json>
          terms_hash?: string
          vehicle_instance_id?: string | null
          version_no?: number
          vin?: string
        }
        Relationships: []
      }
      dealer_automation_settings: {
        Row: {
          auto_check_standard_prep: boolean
          auto_create_print_tasks: boolean
          auto_create_work_from_scraper: boolean
          auto_send_new_to_get_ready: boolean
          auto_send_used_to_get_ready: boolean
          created_at: string
          enable_cpo_detection: boolean
          enable_demo_detection: boolean
          enable_ev_detection: boolean
          id: string
          require_manager_approval_before_passport_publish: boolean
          require_manager_approval_before_print: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto_check_standard_prep?: boolean
          auto_create_print_tasks?: boolean
          auto_create_work_from_scraper?: boolean
          auto_send_new_to_get_ready?: boolean
          auto_send_used_to_get_ready?: boolean
          created_at?: string
          enable_cpo_detection?: boolean
          enable_demo_detection?: boolean
          enable_ev_detection?: boolean
          id?: string
          require_manager_approval_before_passport_publish?: boolean
          require_manager_approval_before_print?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          auto_check_standard_prep?: boolean
          auto_create_print_tasks?: boolean
          auto_create_work_from_scraper?: boolean
          auto_send_new_to_get_ready?: boolean
          auto_send_used_to_get_ready?: boolean
          created_at?: string
          enable_cpo_detection?: boolean
          enable_demo_detection?: boolean
          enable_ev_detection?: boolean
          id?: string
          require_manager_approval_before_passport_publish?: boolean
          require_manager_approval_before_print?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      dealer_branding: {
        Row: {
          accent_color: string | null
          address: string | null
          branding: NonNullable<Json>
          created_at: string
          dealer_name: string | null
          disclaimer: string | null
          id: string
          logo_url: string | null
          phone: string | null
          primary_color: string | null
          secondary_color: string | null
          tagline: string | null
          tenant_id: string
          updated_at: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          accent_color?: string | null
          address?: string | null
          branding?: NonNullable<Json>
          created_at?: string
          dealer_name?: string | null
          disclaimer?: string | null
          id?: string
          logo_url?: string | null
          phone?: string | null
          primary_color?: string | null
          secondary_color?: string | null
          tagline?: string | null
          tenant_id: string
          updated_at?: string
          website?: string | null
        }
        Update: {
          accent_color?: string | null
          address?: string | null
          branding?: NonNullable<Json>
          created_at?: string
          dealer_name?: string | null
          disclaimer?: string | null
          id?: string
          logo_url?: string | null
          phone?: string | null
          primary_color?: string | null
          secondary_color?: string | null
          tagline?: string | null
          tenant_id?: string
          updated_at?: string
          website?: string | null
        }
        Relationships: []
      }
      dealer_cpo_programs: {
        Row: {
          created_at: string
          disclosure: string | null
          headline: string
          id: string
          is_active: boolean
          is_default: boolean
          label: string
          metadata: NonNullable<Json>
          miles: number | null
          months: number | null
          price_add_on: number | null
          program_type: string
          requires_financing: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          disclosure?: string | null
          headline: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          label: string
          metadata?: NonNullable<Json>
          miles?: number | null
          months?: number | null
          price_add_on?: number | null
          program_type?: string
          requires_financing?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          disclosure?: string | null
          headline?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          label?: string
          metadata?: NonNullable<Json>
          miles?: number | null
          months?: number | null
          price_add_on?: number | null
          program_type?: string
          requires_financing?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      dealer_groups: {
        Row: {
          created_at: string
          id: string
          legal_name: string | null
          name: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          legal_name?: string | null
          name: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          legal_name?: string | null
          name?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "dealer_groups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dealer_groups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      dealer_passport_settings: {
        Row: {
          created_at: string
          id: string
          passport_enabled: boolean
          qr_destination_mode: string
          settings: NonNullable<Json>
          show_history_signals: boolean
          show_market_data: boolean
          show_reconditioning: boolean
          show_service_records: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          passport_enabled?: boolean
          qr_destination_mode?: string
          settings?: NonNullable<Json>
          show_history_signals?: boolean
          show_market_data?: boolean
          show_reconditioning?: boolean
          show_service_records?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          passport_enabled?: boolean
          qr_destination_mode?: string
          settings?: NonNullable<Json>
          show_history_signals?: boolean
          show_market_data?: boolean
          show_reconditioning?: boolean
          show_service_records?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      dealer_price_labels: {
        Row: {
          context: string
          created_at: string
          id: string
          is_active: boolean
          is_default: boolean
          label: string
          sort_order: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          context?: string
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          label: string
          sort_order?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          context?: string
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          label?: string
          sort_order?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      dealer_print_settings: {
        Row: {
          addendum_label_size: string
          created_at: string
          id: string
          label_mode: string
          location_id: string | null
          printer_name: string | null
          safe_margin_bottom_inches: number
          safe_margin_left_inches: number
          safe_margin_right_inches: number
          safe_margin_top_inches: number
          scale_percentage: number
          show_crop_marks: boolean
          show_safe_area: boolean
          tenant_id: string
          updated_at: string
          window_label_size: string
          x_offset_inches: number
          y_offset_inches: number
        }
        ComputedFields: never
        Insert: {
          addendum_label_size?: string
          created_at?: string
          id?: string
          label_mode?: string
          location_id?: string | null
          printer_name?: string | null
          safe_margin_bottom_inches?: number
          safe_margin_left_inches?: number
          safe_margin_right_inches?: number
          safe_margin_top_inches?: number
          scale_percentage?: number
          show_crop_marks?: boolean
          show_safe_area?: boolean
          tenant_id: string
          updated_at?: string
          window_label_size?: string
          x_offset_inches?: number
          y_offset_inches?: number
        }
        Update: {
          addendum_label_size?: string
          created_at?: string
          id?: string
          label_mode?: string
          location_id?: string | null
          printer_name?: string | null
          safe_margin_bottom_inches?: number
          safe_margin_left_inches?: number
          safe_margin_right_inches?: number
          safe_margin_top_inches?: number
          scale_percentage?: number
          show_crop_marks?: boolean
          show_safe_area?: boolean
          tenant_id?: string
          updated_at?: string
          window_label_size?: string
          x_offset_inches?: number
          y_offset_inches?: number
        }
        Relationships: []
      }
      dealer_profiles: {
        Row: {
          created_at: string
          policy_version: number
          settings: NonNullable<Json>
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          policy_version?: number
          settings?: NonNullable<Json>
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          policy_version?: number
          settings?: NonNullable<Json>
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dealer_profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dealer_profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      dealer_review_sources: {
        Row: {
          allow_automated_fetch: boolean
          created_at: string
          id: string
          is_active: boolean
          is_primary: boolean
          label: string
          manually_entered: boolean
          metadata: NonNullable<Json>
          profile_url: string | null
          rating: number | null
          review_count: number | null
          source_type: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allow_automated_fetch?: boolean
          created_at?: string
          id?: string
          is_active?: boolean
          is_primary?: boolean
          label?: string
          manually_entered?: boolean
          metadata?: NonNullable<Json>
          profile_url?: string | null
          rating?: number | null
          review_count?: number | null
          source_type?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          allow_automated_fetch?: boolean
          created_at?: string
          id?: string
          is_active?: boolean
          is_primary?: boolean
          label?: string
          manually_entered?: boolean
          metadata?: NonNullable<Json>
          profile_url?: string | null
          rating?: number | null
          review_count?: number | null
          source_type?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      dealer_rule_preferences: {
        Row: {
          auto_archive_signed_packet: boolean
          auto_generate_addendum: boolean
          auto_generate_passport: boolean
          auto_select_templates: boolean
          created_at: string
          id: string
          require_ftc_buyers_guide: boolean
          require_k208: boolean
          rules: NonNullable<Json>
          state: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auto_archive_signed_packet?: boolean
          auto_generate_addendum?: boolean
          auto_generate_passport?: boolean
          auto_select_templates?: boolean
          created_at?: string
          id?: string
          require_ftc_buyers_guide?: boolean
          require_k208?: boolean
          rules?: NonNullable<Json>
          state?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          auto_archive_signed_packet?: boolean
          auto_generate_addendum?: boolean
          auto_generate_passport?: boolean
          auto_select_templates?: boolean
          created_at?: string
          id?: string
          require_ftc_buyers_guide?: boolean
          require_k208?: boolean
          rules?: NonNullable<Json>
          state?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      dealer_settings: {
        Row: {
          created_at: string
          dealer_name: string | null
          default_condition: string | null
          id: string
          is_active: boolean
          legal_name: string | null
          settings: NonNullable<Json>
          state: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dealer_name?: string | null
          default_condition?: string | null
          id?: string
          is_active?: boolean
          legal_name?: string | null
          settings?: NonNullable<Json>
          state?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          dealer_name?: string | null
          default_condition?: string | null
          id?: string
          is_active?: boolean
          legal_name?: string | null
          settings?: NonNullable<Json>
          state?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      dealer_sticker_template_prefs: {
        Row: {
          created_at: string
          id: string
          is_favorite: boolean
          template_id: string
          tenant_id: string
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_favorite?: boolean
          template_id: string
          tenant_id: string
          type: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_favorite?: boolean
          template_id?: string
          tenant_id?: string
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "dealer_sticker_template_prefs_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "sticker_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      dealer_stores: {
        Row: {
          adopt_legacy_matches: boolean
          city: string | null
          created_at: string
          created_by: string | null
          customer_browser_enabled: boolean
          display_name: string
          feed_import_paused: boolean
          feed_price_updates_listing: boolean
          feed_semantics: string
          group_id: string
          id: string
          inventory_feed_enabled: boolean
          inventory_sharing_enabled: boolean
          is_primary_inventory_store: boolean
          legal_name: string | null
          listing_sync_enabled: boolean
          max_count_drop_pct: number | null
          max_invalid_rows: number
          max_snapshot_shrink_pct: number
          min_absent_vehicles: number | null
          missing_snapshot_threshold: number
          phone: string | null
          provider_ids: NonNullable<Json>
          retirement_automation_enabled: boolean
          state: string | null
          status: string
          street: string | null
          subscription_status: string
          tenant_id: string
          updated_at: string
          updated_by: string | null
          website: string | null
          zip: string | null
        }
        ComputedFields: never
        Insert: {
          adopt_legacy_matches?: boolean
          city?: string | null
          created_at?: string
          created_by?: string | null
          customer_browser_enabled?: boolean
          display_name: string
          feed_import_paused?: boolean
          feed_price_updates_listing?: boolean
          feed_semantics?: string
          group_id: string
          id?: string
          inventory_feed_enabled?: boolean
          inventory_sharing_enabled?: boolean
          is_primary_inventory_store?: boolean
          legal_name?: string | null
          listing_sync_enabled?: boolean
          max_count_drop_pct?: number | null
          max_invalid_rows?: number
          max_snapshot_shrink_pct?: number
          min_absent_vehicles?: number | null
          missing_snapshot_threshold?: number
          phone?: string | null
          provider_ids?: NonNullable<Json>
          retirement_automation_enabled?: boolean
          state?: string | null
          status?: string
          street?: string | null
          subscription_status?: string
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
          website?: string | null
          zip?: string | null
        }
        Update: {
          adopt_legacy_matches?: boolean
          city?: string | null
          created_at?: string
          created_by?: string | null
          customer_browser_enabled?: boolean
          display_name?: string
          feed_import_paused?: boolean
          feed_price_updates_listing?: boolean
          feed_semantics?: string
          group_id?: string
          id?: string
          inventory_feed_enabled?: boolean
          inventory_sharing_enabled?: boolean
          is_primary_inventory_store?: boolean
          legal_name?: string | null
          listing_sync_enabled?: boolean
          max_count_drop_pct?: number | null
          max_invalid_rows?: number
          max_snapshot_shrink_pct?: number
          min_absent_vehicles?: number | null
          missing_snapshot_threshold?: number
          phone?: string | null
          provider_ids?: NonNullable<Json>
          retirement_automation_enabled?: boolean
          state?: string | null
          status?: string
          street?: string | null
          subscription_status?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
          website?: string | null
          zip?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dealer_stores_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "dealer_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dealer_stores_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dealer_stores_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      dealer_subscriptions: {
        Row: {
          active_product_slugs: string[]
          bundle_slug: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          dealer_id: string
          id: string
          plan_tier: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active_product_slugs?: string[]
          bundle_slug?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          dealer_id: string
          id?: string
          plan_tier?: string
          status?: string
          updated_at?: string
        }
        Update: {
          active_product_slugs?: string[]
          bundle_slug?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          dealer_id?: string
          id?: string
          plan_tier?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      dealer_template_customizations: {
        Row: {
          accent_color: string | null
          addendum_wording: string | null
          created_at: string
          default_benefits: NonNullable<Json>
          disclaimer_override: string | null
          id: string
          logo_enabled: boolean
          preferred_label_mode: string | null
          qr_enabled: boolean
          secondary_color: string | null
          section_label_overrides: NonNullable<Json>
          template_id: string
          tenant_id: string
          updated_at: string
          value_prop_override: string | null
        }
        ComputedFields: never
        Insert: {
          accent_color?: string | null
          addendum_wording?: string | null
          created_at?: string
          default_benefits?: NonNullable<Json>
          disclaimer_override?: string | null
          id?: string
          logo_enabled?: boolean
          preferred_label_mode?: string | null
          qr_enabled?: boolean
          secondary_color?: string | null
          section_label_overrides?: NonNullable<Json>
          template_id: string
          tenant_id: string
          updated_at?: string
          value_prop_override?: string | null
        }
        Update: {
          accent_color?: string | null
          addendum_wording?: string | null
          created_at?: string
          default_benefits?: NonNullable<Json>
          disclaimer_override?: string | null
          id?: string
          logo_enabled?: boolean
          preferred_label_mode?: string | null
          qr_enabled?: boolean
          secondary_color?: string | null
          section_label_overrides?: NonNullable<Json>
          template_id?: string
          tenant_id?: string
          updated_at?: string
          value_prop_override?: string | null
        }
        Relationships: []
      }
      dealer_template_preferences: {
        Row: {
          created_at: string
          dealer_cpo_template: string | null
          default_addendum_template: string | null
          default_window_template: string | null
          id: string
          luxury_template: string | null
          new_window_template: string | null
          oem_cpo_template: string | null
          settings: NonNullable<Json>
          tenant_id: string
          updated_at: string
          used_window_template: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dealer_cpo_template?: string | null
          default_addendum_template?: string | null
          default_window_template?: string | null
          id?: string
          luxury_template?: string | null
          new_window_template?: string | null
          oem_cpo_template?: string | null
          settings?: NonNullable<Json>
          tenant_id: string
          updated_at?: string
          used_window_template?: string | null
        }
        Update: {
          created_at?: string
          dealer_cpo_template?: string | null
          default_addendum_template?: string | null
          default_window_template?: string | null
          id?: string
          luxury_template?: string | null
          new_window_template?: string | null
          oem_cpo_template?: string | null
          settings?: NonNullable<Json>
          tenant_id?: string
          updated_at?: string
          used_window_template?: string | null
        }
        Relationships: []
      }
      dealer_work_items: {
        Row: {
          assigned_to: string | null
          completed_at: string | null
          completed_by: string | null
          condition: string | null
          created_at: string
          department: string
          description: string | null
          due_at: string | null
          id: string
          metadata: NonNullable<Json>
          priority: string
          source: string
          status: string
          stock: string | null
          store_id: string | null
          tenant_id: string | null
          title: string
          updated_at: string
          vehicle_id: string | null
          vehicle_title: string | null
          vin: string | null
          work_type: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          completed_at?: string | null
          completed_by?: string | null
          condition?: string | null
          created_at?: string
          department?: string
          description?: string | null
          due_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          priority?: string
          source?: string
          status?: string
          stock?: string | null
          store_id?: string | null
          tenant_id?: string | null
          title: string
          updated_at?: string
          vehicle_id?: string | null
          vehicle_title?: string | null
          vin?: string | null
          work_type: string
        }
        Update: {
          assigned_to?: string | null
          completed_at?: string | null
          completed_by?: string | null
          condition?: string | null
          created_at?: string
          department?: string
          description?: string | null
          due_at?: string | null
          id?: string
          metadata?: NonNullable<Json>
          priority?: string
          source?: string
          status?: string
          stock?: string | null
          store_id?: string | null
          tenant_id?: string | null
          title?: string
          updated_at?: string
          vehicle_id?: string | null
          vehicle_title?: string | null
          vin?: string | null
          work_type?: string
        }
        Relationships: []
      }
      demo_requests: {
        Row: {
          created_at: string
          dealership_name: string | null
          email: string
          id: string
          message: string | null
          name: string
          phone: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dealership_name?: string | null
          email: string
          id?: string
          message?: string | null
          name: string
          phone?: string | null
        }
        Update: {
          created_at?: string
          dealership_name?: string | null
          email?: string
          id?: string
          message?: string | null
          name?: string
          phone?: string | null
        }
        Relationships: []
      }
      dept_signoff_tokens: {
        Row: {
          created_at: string
          created_by: string | null
          department: string
          expires_at: string
          id: string
          purpose: string
          status: string
          stock_number: string | null
          tenant_id: string
          token: string
          updated_at: string
          used_at: string | null
          vehicle_listing_id: string | null
          vin: string
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          department: string
          expires_at?: string
          id?: string
          purpose?: string
          status?: string
          stock_number?: string | null
          tenant_id: string
          token: string
          updated_at?: string
          used_at?: string | null
          vehicle_listing_id?: string | null
          vin: string
          ymm?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          department?: string
          expires_at?: string
          id?: string
          purpose?: string
          status?: string
          stock_number?: string | null
          tenant_id?: string
          token?: string
          updated_at?: string
          used_at?: string | null
          vehicle_listing_id?: string | null
          vin?: string
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dept_signoff_tokens_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dept_signoff_tokens_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dept_signoff_tokens_vehicle_listing_id_fkey"
            columns: ["vehicle_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      description_budget_overrides: {
        Row: {
          actor_role: string | null
          actor_user_id: string
          created_at: string
          expires_at: string | null
          id: string
          reason: string
          scope: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_role?: string | null
          actor_user_id: string
          created_at?: string
          expires_at?: string | null
          id?: string
          reason: string
          scope?: string
          tenant_id: string
        }
        Update: {
          actor_role?: string | null
          actor_user_id?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          reason?: string
          scope?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "description_budget_overrides_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_budget_overrides_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_cases: {
        Row: {
          archived_at: string | null
          configuration_version: string | null
          created_at: string
          current_master_version_id: string | null
          current_source_data_version: string | null
          fact_confidence: number | null
          id: string
          last_error_message: string | null
          last_failure_at: string | null
          last_orchestrated_at: string | null
          last_refresh_milestone: number | null
          last_success_at: string | null
          lock_version: number
          master_lock_reason: string | null
          master_locked: boolean
          master_locked_at: string | null
          master_locked_by: string | null
          open_exception_count: number
          potentially_stale: boolean
          processed_source_data_version: string | null
          publication_eligibility: string
          published_master_version_id: string | null
          quality_score: number | null
          review_mode: string | null
          status: string
          tenant_id: string
          updated_at: string
          vehicle_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          configuration_version?: string | null
          created_at?: string
          current_master_version_id?: string | null
          current_source_data_version?: string | null
          fact_confidence?: number | null
          id?: string
          last_error_message?: string | null
          last_failure_at?: string | null
          last_orchestrated_at?: string | null
          last_refresh_milestone?: number | null
          last_success_at?: string | null
          lock_version?: number
          master_lock_reason?: string | null
          master_locked?: boolean
          master_locked_at?: string | null
          master_locked_by?: string | null
          open_exception_count?: number
          potentially_stale?: boolean
          processed_source_data_version?: string | null
          publication_eligibility?: string
          published_master_version_id?: string | null
          quality_score?: number | null
          review_mode?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
          vehicle_id: string
          vin: string
        }
        Update: {
          archived_at?: string | null
          configuration_version?: string | null
          created_at?: string
          current_master_version_id?: string | null
          current_source_data_version?: string | null
          fact_confidence?: number | null
          id?: string
          last_error_message?: string | null
          last_failure_at?: string | null
          last_orchestrated_at?: string | null
          last_refresh_milestone?: number | null
          last_success_at?: string | null
          lock_version?: number
          master_lock_reason?: string | null
          master_locked?: boolean
          master_locked_at?: string | null
          master_locked_by?: string | null
          open_exception_count?: number
          potentially_stale?: boolean
          processed_source_data_version?: string | null
          publication_eligibility?: string
          published_master_version_id?: string | null
          quality_score?: number | null
          review_mode?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "description_cases_current_master_fk"
            columns: ["current_master_version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_cases_published_master_fk"
            columns: ["published_master_version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_cases_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_cases_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_cases_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      description_channel_policies: {
        Row: {
          active: boolean
          change_reason: string | null
          channel: string
          created_at: string
          id: string
          last_reviewed: string | null
          policy_json: NonNullable<Json>
          policy_version: string | null
          reviewed_by: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          change_reason?: string | null
          channel: string
          created_at?: string
          id?: string
          last_reviewed?: string | null
          policy_json?: NonNullable<Json>
          policy_version?: string | null
          reviewed_by?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          change_reason?: string | null
          channel?: string
          created_at?: string
          id?: string
          last_reviewed?: string | null
          policy_json?: NonNullable<Json>
          policy_version?: string | null
          reviewed_by?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "description_channel_policies_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_channel_policies_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_channel_versions: {
        Row: {
          channel: string
          channel_policy_version: string | null
          character_count: number | null
          character_limit: number | null
          content: string
          created_at: string
          description_case_id: string
          id: string
          language: string
          locale: string
          lock_reason: string | null
          locked: boolean
          locked_at: string | null
          locked_by: string | null
          manual_edit: boolean
          master_version_id: string
          meta_description: string | null
          potentially_stale: boolean
          quality_score: number | null
          read_time_seconds: number | null
          repair_json: Json | null
          score_breakdown_json: Json | null
          seo_title: string | null
          tenant_id: string
          updated_at: string
          validation_status: string
          vehicle_id: string
          word_count: number | null
        }
        ComputedFields: never
        Insert: {
          channel: string
          channel_policy_version?: string | null
          character_count?: number | null
          character_limit?: number | null
          content: string
          created_at?: string
          description_case_id: string
          id?: string
          language?: string
          locale?: string
          lock_reason?: string | null
          locked?: boolean
          locked_at?: string | null
          locked_by?: string | null
          manual_edit?: boolean
          master_version_id: string
          meta_description?: string | null
          potentially_stale?: boolean
          quality_score?: number | null
          read_time_seconds?: number | null
          repair_json?: Json | null
          score_breakdown_json?: Json | null
          seo_title?: string | null
          tenant_id: string
          updated_at?: string
          validation_status?: string
          vehicle_id: string
          word_count?: number | null
        }
        Update: {
          channel?: string
          channel_policy_version?: string | null
          character_count?: number | null
          character_limit?: number | null
          content?: string
          created_at?: string
          description_case_id?: string
          id?: string
          language?: string
          locale?: string
          lock_reason?: string | null
          locked?: boolean
          locked_at?: string | null
          locked_by?: string | null
          manual_edit?: boolean
          master_version_id?: string
          meta_description?: string | null
          potentially_stale?: boolean
          quality_score?: number | null
          read_time_seconds?: number | null
          repair_json?: Json | null
          score_breakdown_json?: Json | null
          seo_title?: string | null
          tenant_id?: string
          updated_at?: string
          validation_status?: string
          vehicle_id?: string
          word_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "description_channel_versions_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_channel_versions_master_version_id_fkey"
            columns: ["master_version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_channel_versions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_channel_versions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_deliveries: {
        Row: {
          attempt_count: number
          channel_version_id: string | null
          connector_status: string
          created_at: string
          delivery_mode: string
          description_case_id: string
          destination: string
          failed_at: string | null
          id: string
          idempotency_key: string
          published_at: string | null
          remote_identifier: string | null
          request_metadata: NonNullable<Json>
          response_metadata: NonNullable<Json>
          status: string
          tenant_id: string
          updated_at: string
          vehicle_id: string
          version_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_count?: number
          channel_version_id?: string | null
          connector_status?: string
          created_at?: string
          delivery_mode?: string
          description_case_id: string
          destination: string
          failed_at?: string | null
          id?: string
          idempotency_key: string
          published_at?: string | null
          remote_identifier?: string | null
          request_metadata?: NonNullable<Json>
          response_metadata?: NonNullable<Json>
          status?: string
          tenant_id: string
          updated_at?: string
          vehicle_id: string
          version_id?: string | null
        }
        Update: {
          attempt_count?: number
          channel_version_id?: string | null
          connector_status?: string
          created_at?: string
          delivery_mode?: string
          description_case_id?: string
          destination?: string
          failed_at?: string | null
          id?: string
          idempotency_key?: string
          published_at?: string | null
          remote_identifier?: string | null
          request_metadata?: NonNullable<Json>
          response_metadata?: NonNullable<Json>
          status?: string
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "description_deliveries_channel_version_id_fkey"
            columns: ["channel_version_id"]
            isOneToOne: false
            referencedRelation: "description_channel_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_deliveries_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_deliveries_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_deliveries_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_deliveries_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      description_exceptions: {
        Row: {
          assigned_to: string | null
          blocking: boolean
          channel: string | null
          created_at: string
          description_case_id: string
          details_json: NonNullable<Json>
          exception_type: string
          field_key: string | null
          id: string
          resolution: string | null
          resolved_at: string | null
          resolved_by: string | null
          severity: string
          status: string
          summary: string | null
          tenant_id: string
          title: string
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          blocking?: boolean
          channel?: string | null
          created_at?: string
          description_case_id: string
          details_json?: NonNullable<Json>
          exception_type: string
          field_key?: string | null
          id?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          status?: string
          summary?: string | null
          tenant_id: string
          title: string
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          assigned_to?: string | null
          blocking?: boolean
          channel?: string | null
          created_at?: string
          description_case_id?: string
          details_json?: NonNullable<Json>
          exception_type?: string
          field_key?: string | null
          id?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          status?: string
          summary?: string | null
          tenant_id?: string
          title?: string
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "description_exceptions_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_exceptions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_exceptions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_fact_overrides: {
        Row: {
          created_at: string
          decided_at: string
          decided_by: string | null
          decision: string
          description_case_id: string
          field_key: string
          id: string
          reason: string | null
          source_note: string | null
          tenant_id: string
          updated_at: string
          value: string | null
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decided_at?: string
          decided_by?: string | null
          decision: string
          description_case_id: string
          field_key: string
          id?: string
          reason?: string | null
          source_note?: string | null
          tenant_id: string
          updated_at?: string
          value?: string | null
          vehicle_id: string
        }
        Update: {
          created_at?: string
          decided_at?: string
          decided_by?: string | null
          decision?: string
          description_case_id?: string
          field_key?: string
          id?: string
          reason?: string | null
          source_note?: string | null
          tenant_id?: string
          updated_at?: string
          value?: string | null
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "description_fact_overrides_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_fact_overrides_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_fact_overrides_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_fact_snapshots: {
        Row: {
          conflicts_json: NonNullable<Json>
          created_at: string
          description_case_id: string
          excluded_claims_json: NonNullable<Json>
          fact_confidence: number | null
          facts_json: NonNullable<Json>
          features_json: NonNullable<Json>
          id: string
          market_context_json: NonNullable<Json>
          source_data_version: string
          source_lineage_json: NonNullable<Json>
          tenant_id: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          conflicts_json?: NonNullable<Json>
          created_at?: string
          description_case_id: string
          excluded_claims_json?: NonNullable<Json>
          fact_confidence?: number | null
          facts_json?: NonNullable<Json>
          features_json?: NonNullable<Json>
          id?: string
          market_context_json?: NonNullable<Json>
          source_data_version: string
          source_lineage_json?: NonNullable<Json>
          tenant_id: string
          vehicle_id: string
        }
        Update: {
          conflicts_json?: NonNullable<Json>
          created_at?: string
          description_case_id?: string
          excluded_claims_json?: NonNullable<Json>
          fact_confidence?: number | null
          facts_json?: NonNullable<Json>
          features_json?: NonNullable<Json>
          id?: string
          market_context_json?: NonNullable<Json>
          source_data_version?: string
          source_lineage_json?: NonNullable<Json>
          tenant_id?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "description_fact_snapshots_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_fact_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_fact_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_feature_selections: {
        Row: {
          aliases_seen: string[]
          canonical_feature_id: string
          category: string
          confidence: number | null
          conflict: boolean
          created_at: string
          description_case_id: string
          description_eligible: boolean
          display_name: string
          id: string
          origin: string
          package_id: string | null
          package_name: string | null
          priority_rank: number | null
          priority_score: number | null
          public_eligible: boolean
          selected: boolean
          selection_actor: string
          selection_reason: string | null
          selection_user_id: string | null
          source: string | null
          tenant_id: string
          vehicle_id: string
          version_id: string | null
        }
        ComputedFields: never
        Insert: {
          aliases_seen?: string[]
          canonical_feature_id: string
          category: string
          confidence?: number | null
          conflict?: boolean
          created_at?: string
          description_case_id: string
          description_eligible?: boolean
          display_name: string
          id?: string
          origin: string
          package_id?: string | null
          package_name?: string | null
          priority_rank?: number | null
          priority_score?: number | null
          public_eligible?: boolean
          selected?: boolean
          selection_actor?: string
          selection_reason?: string | null
          selection_user_id?: string | null
          source?: string | null
          tenant_id: string
          vehicle_id: string
          version_id?: string | null
        }
        Update: {
          aliases_seen?: string[]
          canonical_feature_id?: string
          category?: string
          confidence?: number | null
          conflict?: boolean
          created_at?: string
          description_case_id?: string
          description_eligible?: boolean
          display_name?: string
          id?: string
          origin?: string
          package_id?: string | null
          package_name?: string | null
          priority_rank?: number | null
          priority_score?: number | null
          public_eligible?: boolean
          selected?: boolean
          selection_actor?: string
          selection_reason?: string | null
          selection_user_id?: string | null
          source?: string | null
          tenant_id?: string
          vehicle_id?: string
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "description_feature_selections_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_feature_selections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_feature_selections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_feature_selections_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      description_generation_budgets: {
        Row: {
          created_at: string
          currency: string
          daily_generation_limit: number | null
          hard_stop_pct: number
          max_channels_per_batch: number
          max_cost_per_generation: number | null
          max_repair_attempts: number
          monthly_generation_budget: number | null
          monthly_preview_budget: number | null
          per_user_daily_limit: number | null
          tenant_id: string
          updated_at: string
          updated_by: string | null
          warning_threshold_pct: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          currency?: string
          daily_generation_limit?: number | null
          hard_stop_pct?: number
          max_channels_per_batch?: number
          max_cost_per_generation?: number | null
          max_repair_attempts?: number
          monthly_generation_budget?: number | null
          monthly_preview_budget?: number | null
          per_user_daily_limit?: number | null
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
          warning_threshold_pct?: number
        }
        Update: {
          created_at?: string
          currency?: string
          daily_generation_limit?: number | null
          hard_stop_pct?: number
          max_channels_per_batch?: number
          max_cost_per_generation?: number | null
          max_repair_attempts?: number
          monthly_generation_budget?: number | null
          monthly_preview_budget?: number | null
          per_user_daily_limit?: number | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
          warning_threshold_pct?: number
        }
        Relationships: [
          {
            foreignKeyName: "description_generation_budgets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_generation_budgets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_jobs: {
        Row: {
          attempt_count: number
          completed_at: string | null
          created_at: string
          description_case_id: string | null
          failed_at: string | null
          id: string
          idempotency_key: string
          job_type: string
          last_error_code: string | null
          last_error_message: string | null
          max_attempts: number
          payload_json: NonNullable<Json>
          scheduled_at: string
          started_at: string | null
          status: string
          tenant_id: string
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_count?: number
          completed_at?: string | null
          created_at?: string
          description_case_id?: string | null
          failed_at?: string | null
          id?: string
          idempotency_key: string
          job_type?: string
          last_error_code?: string | null
          last_error_message?: string | null
          max_attempts?: number
          payload_json?: NonNullable<Json>
          scheduled_at?: string
          started_at?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          attempt_count?: number
          completed_at?: string | null
          created_at?: string
          description_case_id?: string | null
          failed_at?: string | null
          id?: string
          idempotency_key?: string
          job_type?: string
          last_error_code?: string | null
          last_error_message?: string | null
          max_attempts?: number
          payload_json?: NonNullable<Json>
          scheduled_at?: string
          started_at?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "description_jobs_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_model_executions: {
        Row: {
          attempt_number: number
          cached_input_tokens: number | null
          channel: string | null
          completed_at: string | null
          correlation_id: string | null
          cost_amount: number | null
          cost_may_have_occurred: boolean
          cost_state: string
          created_at: string
          currency: string
          description_case_id: string | null
          error_category: string | null
          error_code: string | null
          execution_kind: string
          id: string
          input_tokens: number | null
          is_preview: boolean
          job_id: string | null
          latency_ms: number | null
          model: string
          outcome: string
          output_tokens: number | null
          pricing_version: string | null
          prompt_checksum: string | null
          prompt_policy_version: string | null
          provider: string
          reasoning_tokens: number | null
          requested_by: string | null
          started_at: string
          tenant_id: string
          vehicle_id: string | null
          version_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_number?: number
          cached_input_tokens?: number | null
          channel?: string | null
          completed_at?: string | null
          correlation_id?: string | null
          cost_amount?: number | null
          cost_may_have_occurred?: boolean
          cost_state?: string
          created_at?: string
          currency?: string
          description_case_id?: string | null
          error_category?: string | null
          error_code?: string | null
          execution_kind?: string
          id?: string
          input_tokens?: number | null
          is_preview?: boolean
          job_id?: string | null
          latency_ms?: number | null
          model: string
          outcome?: string
          output_tokens?: number | null
          pricing_version?: string | null
          prompt_checksum?: string | null
          prompt_policy_version?: string | null
          provider: string
          reasoning_tokens?: number | null
          requested_by?: string | null
          started_at?: string
          tenant_id: string
          vehicle_id?: string | null
          version_id?: string | null
        }
        Update: {
          attempt_number?: number
          cached_input_tokens?: number | null
          channel?: string | null
          completed_at?: string | null
          correlation_id?: string | null
          cost_amount?: number | null
          cost_may_have_occurred?: boolean
          cost_state?: string
          created_at?: string
          currency?: string
          description_case_id?: string | null
          error_category?: string | null
          error_code?: string | null
          execution_kind?: string
          id?: string
          input_tokens?: number | null
          is_preview?: boolean
          job_id?: string | null
          latency_ms?: number | null
          model?: string
          outcome?: string
          output_tokens?: number | null
          pricing_version?: string | null
          prompt_checksum?: string | null
          prompt_policy_version?: string | null
          provider?: string
          reasoning_tokens?: number | null
          requested_by?: string | null
          started_at?: string
          tenant_id?: string
          vehicle_id?: string | null
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "description_model_executions_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_model_executions_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "description_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_model_executions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_model_executions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_model_executions_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      description_preflight_results: {
        Row: {
          blocking_codes: string[]
          channel: string | null
          created_at: string
          description_case_id: string | null
          findings_json: NonNullable<Json>
          id: string
          passed: boolean
          requested_by: string | null
          summary: string | null
          tenant_id: string
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          blocking_codes?: string[]
          channel?: string | null
          created_at?: string
          description_case_id?: string | null
          findings_json?: NonNullable<Json>
          id?: string
          passed: boolean
          requested_by?: string | null
          summary?: string | null
          tenant_id: string
          vehicle_id?: string | null
        }
        Update: {
          blocking_codes?: string[]
          channel?: string | null
          created_at?: string
          description_case_id?: string | null
          findings_json?: NonNullable<Json>
          id?: string
          passed?: boolean
          requested_by?: string | null
          summary?: string | null
          tenant_id?: string
          vehicle_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "description_preflight_results_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_preflight_results_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_preflight_results_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_settings: {
        Row: {
          accessory_language_allowed: boolean
          brand_voice: string | null
          class_rules: NonNullable<Json>
          configuration_version: string
          cpo_language_allowed: boolean
          created_at: string
          cta_template: string | null
          dealer_name_format: string | null
          default_tone: string
          enabled_channels: NonNullable<Json>
          generation_model: string
          generation_provider: string
          geo_origin_zip: string | null
          geo_radius_miles: number
          internal_publication_enabled: boolean
          knowledge_revision: string | null
          market_context_allowed: boolean
          max_length: number
          min_length: number
          price_in_description: boolean
          primary_city: string | null
          prohibited_phrases: NonNullable<Json>
          prompt_profile: string
          prompt_version: string
          quality_threshold: number
          reasoning_effort: string | null
          refresh_abundant_days_supply: number
          refresh_abundant_supply_count: number
          refresh_age_days: number
          refresh_require_abundant_supply: boolean
          refresh_supply_evidence_max_age_days: number
          required_legal_text: string | null
          review_mode: string
          review_mode_by_class: NonNullable<Json>
          selling_areas: NonNullable<Json>
          selling_areas_meta: NonNullable<Json>
          state: string | null
          tenant_id: string
          updated_at: string
          updated_by: string | null
          verbosity: string | null
          warranty_language_allowed: boolean
        }
        ComputedFields: never
        Insert: {
          accessory_language_allowed?: boolean
          brand_voice?: string | null
          class_rules?: NonNullable<Json>
          configuration_version?: string
          cpo_language_allowed?: boolean
          created_at?: string
          cta_template?: string | null
          dealer_name_format?: string | null
          default_tone?: string
          enabled_channels?: NonNullable<Json>
          generation_model?: string
          generation_provider?: string
          geo_origin_zip?: string | null
          geo_radius_miles?: number
          internal_publication_enabled?: boolean
          knowledge_revision?: string | null
          market_context_allowed?: boolean
          max_length?: number
          min_length?: number
          price_in_description?: boolean
          primary_city?: string | null
          prohibited_phrases?: NonNullable<Json>
          prompt_profile?: string
          prompt_version?: string
          quality_threshold?: number
          reasoning_effort?: string | null
          refresh_abundant_days_supply?: number
          refresh_abundant_supply_count?: number
          refresh_age_days?: number
          refresh_require_abundant_supply?: boolean
          refresh_supply_evidence_max_age_days?: number
          required_legal_text?: string | null
          review_mode?: string
          review_mode_by_class?: NonNullable<Json>
          selling_areas?: NonNullable<Json>
          selling_areas_meta?: NonNullable<Json>
          state?: string | null
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
          verbosity?: string | null
          warranty_language_allowed?: boolean
        }
        Update: {
          accessory_language_allowed?: boolean
          brand_voice?: string | null
          class_rules?: NonNullable<Json>
          configuration_version?: string
          cpo_language_allowed?: boolean
          created_at?: string
          cta_template?: string | null
          dealer_name_format?: string | null
          default_tone?: string
          enabled_channels?: NonNullable<Json>
          generation_model?: string
          generation_provider?: string
          geo_origin_zip?: string | null
          geo_radius_miles?: number
          internal_publication_enabled?: boolean
          knowledge_revision?: string | null
          market_context_allowed?: boolean
          max_length?: number
          min_length?: number
          price_in_description?: boolean
          primary_city?: string | null
          prohibited_phrases?: NonNullable<Json>
          prompt_profile?: string
          prompt_version?: string
          quality_threshold?: number
          reasoning_effort?: string | null
          refresh_abundant_days_supply?: number
          refresh_abundant_supply_count?: number
          refresh_age_days?: number
          refresh_require_abundant_supply?: boolean
          refresh_supply_evidence_max_age_days?: number
          required_legal_text?: string | null
          review_mode?: string
          review_mode_by_class?: NonNullable<Json>
          selling_areas?: NonNullable<Json>
          selling_areas_meta?: NonNullable<Json>
          state?: string | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
          verbosity?: string | null
          warranty_language_allowed?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "description_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_validation_overrides: {
        Row: {
          actor_role: string | null
          actor_user_id: string
          created_at: string
          description_case_id: string
          id: string
          reason: string
          tenant_id: string
          validator_codes: string[]
          version_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_role?: string | null
          actor_user_id: string
          created_at?: string
          description_case_id: string
          id?: string
          reason: string
          tenant_id: string
          validator_codes: string[]
          version_id?: string | null
        }
        Update: {
          actor_role?: string | null
          actor_user_id?: string
          created_at?: string
          description_case_id?: string
          id?: string
          reason?: string
          tenant_id?: string
          validator_codes?: string[]
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "description_validation_overrides_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_validation_overrides_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_validation_overrides_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_validation_overrides_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      description_validation_results: {
        Row: {
          blocking: boolean
          channel_version_id: string | null
          claim_text: string | null
          created_at: string
          description_case_id: string
          fact_path: string | null
          id: string
          message: string
          resolved_at: string | null
          resolved_by: string | null
          severity: string
          source_reference: string | null
          status: string
          tenant_id: string
          validator_code: string
          version_id: string | null
        }
        ComputedFields: never
        Insert: {
          blocking?: boolean
          channel_version_id?: string | null
          claim_text?: string | null
          created_at?: string
          description_case_id: string
          fact_path?: string | null
          id?: string
          message: string
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          source_reference?: string | null
          status?: string
          tenant_id: string
          validator_code: string
          version_id?: string | null
        }
        Update: {
          blocking?: boolean
          channel_version_id?: string | null
          claim_text?: string | null
          created_at?: string
          description_case_id?: string
          fact_path?: string | null
          id?: string
          message?: string
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          source_reference?: string | null
          status?: string
          tenant_id?: string
          validator_code?: string
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "description_validation_results_channel_version_id_fkey"
            columns: ["channel_version_id"]
            isOneToOne: false
            referencedRelation: "description_channel_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_validation_results_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_validation_results_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_validation_results_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_validation_results_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      description_versions: {
        Row: {
          approval_status: string
          approved_at: string | null
          approved_by: string | null
          candidate_json: Json | null
          channel_policy_version: string | null
          character_count: number | null
          claimed_fact_ids: string[]
          compliance_review_state: string
          configuration_version: string | null
          content: string
          correlation_id: string | null
          created_at: string
          created_by_type: string
          created_by_user_id: string | null
          description_case_id: string
          edit_reason: string | null
          evidence_audit_json: NonNullable<Json>
          fact_roles_json: NonNullable<Json>
          fact_snapshot_id: string | null
          generation_model: string | null
          headline: string | null
          id: string
          input_checksum: string | null
          knowledge_modules: string[]
          knowledge_revision: string | null
          language: string
          locale: string
          manual_edit: boolean
          model_execution_id: string | null
          parent_version_id: string | null
          pipeline_stage: string | null
          prompt_checksum: string | null
          prompt_profile: string | null
          prompt_version: string | null
          quality_score: number | null
          read_time_seconds: number | null
          readability_json: Json | null
          repair_json: Json | null
          score_breakdown_json: Json | null
          score_version: string | null
          selected_feature_checksum: string | null
          seo_targeting_json: Json | null
          source_data_version: string | null
          tenant_id: string
          tone: string | null
          truth_snapshot_id: string | null
          uniqueness_json: Json | null
          validation_status: string
          vehicle_id: string
          version_number: number
          version_type: string
          voice_profile_id: string | null
          voice_profile_version: string | null
          word_count: number | null
        }
        ComputedFields: never
        Insert: {
          approval_status?: string
          approved_at?: string | null
          approved_by?: string | null
          candidate_json?: Json | null
          channel_policy_version?: string | null
          character_count?: number | null
          claimed_fact_ids?: string[]
          compliance_review_state?: string
          configuration_version?: string | null
          content: string
          correlation_id?: string | null
          created_at?: string
          created_by_type?: string
          created_by_user_id?: string | null
          description_case_id: string
          edit_reason?: string | null
          evidence_audit_json?: NonNullable<Json>
          fact_roles_json?: NonNullable<Json>
          fact_snapshot_id?: string | null
          generation_model?: string | null
          headline?: string | null
          id?: string
          input_checksum?: string | null
          knowledge_modules?: string[]
          knowledge_revision?: string | null
          language?: string
          locale?: string
          manual_edit?: boolean
          model_execution_id?: string | null
          parent_version_id?: string | null
          pipeline_stage?: string | null
          prompt_checksum?: string | null
          prompt_profile?: string | null
          prompt_version?: string | null
          quality_score?: number | null
          read_time_seconds?: number | null
          readability_json?: Json | null
          repair_json?: Json | null
          score_breakdown_json?: Json | null
          score_version?: string | null
          selected_feature_checksum?: string | null
          seo_targeting_json?: Json | null
          source_data_version?: string | null
          tenant_id: string
          tone?: string | null
          truth_snapshot_id?: string | null
          uniqueness_json?: Json | null
          validation_status?: string
          vehicle_id: string
          version_number: number
          version_type?: string
          voice_profile_id?: string | null
          voice_profile_version?: string | null
          word_count?: number | null
        }
        Update: {
          approval_status?: string
          approved_at?: string | null
          approved_by?: string | null
          candidate_json?: Json | null
          channel_policy_version?: string | null
          character_count?: number | null
          claimed_fact_ids?: string[]
          compliance_review_state?: string
          configuration_version?: string | null
          content?: string
          correlation_id?: string | null
          created_at?: string
          created_by_type?: string
          created_by_user_id?: string | null
          description_case_id?: string
          edit_reason?: string | null
          evidence_audit_json?: NonNullable<Json>
          fact_roles_json?: NonNullable<Json>
          fact_snapshot_id?: string | null
          generation_model?: string | null
          headline?: string | null
          id?: string
          input_checksum?: string | null
          knowledge_modules?: string[]
          knowledge_revision?: string | null
          language?: string
          locale?: string
          manual_edit?: boolean
          model_execution_id?: string | null
          parent_version_id?: string | null
          pipeline_stage?: string | null
          prompt_checksum?: string | null
          prompt_profile?: string | null
          prompt_version?: string | null
          quality_score?: number | null
          read_time_seconds?: number | null
          readability_json?: Json | null
          repair_json?: Json | null
          score_breakdown_json?: Json | null
          score_version?: string | null
          selected_feature_checksum?: string | null
          seo_targeting_json?: Json | null
          source_data_version?: string | null
          tenant_id?: string
          tone?: string | null
          truth_snapshot_id?: string | null
          uniqueness_json?: Json | null
          validation_status?: string
          vehicle_id?: string
          version_number?: number
          version_type?: string
          voice_profile_id?: string | null
          voice_profile_version?: string | null
          word_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "description_versions_description_case_id_fkey"
            columns: ["description_case_id"]
            isOneToOne: false
            referencedRelation: "description_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_versions_fact_snapshot_id_fkey"
            columns: ["fact_snapshot_id"]
            isOneToOne: false
            referencedRelation: "description_fact_snapshots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_versions_model_execution_id_fkey"
            columns: ["model_execution_id"]
            isOneToOne: false
            referencedRelation: "description_model_executions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_versions_parent_version_id_fkey"
            columns: ["parent_version_id"]
            isOneToOne: false
            referencedRelation: "description_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_versions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_versions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      description_voice_profiles: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          approved_claims: string[]
          change_reason: string | null
          city: string | null
          created_at: string
          created_by: string | null
          dealer_name: string | null
          id: string
          profile_json: NonNullable<Json>
          state: string | null
          status: string
          tenant_id: string
          updated_at: string
          version: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          approved_claims?: string[]
          change_reason?: string | null
          city?: string | null
          created_at?: string
          created_by?: string | null
          dealer_name?: string | null
          id?: string
          profile_json?: NonNullable<Json>
          state?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
          version: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          approved_claims?: string[]
          change_reason?: string | null
          city?: string | null
          created_at?: string
          created_by?: string | null
          dealer_name?: string | null
          id?: string
          profile_json?: NonNullable<Json>
          state?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "description_voice_profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "description_voice_profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      detail_signoffs: {
        Row: {
          content_hash: string | null
          created_at: string
          created_by: string | null
          customer_ip: string | null
          detail_types: NonNullable<Json>
          esign_consent: Json | null
          id: string
          installs: NonNullable<Json>
          is_third_party: boolean
          notes: string | null
          performer_name: string | null
          performer_role: string | null
          photos: NonNullable<Json>
          provider_company: string | null
          provider_contact: string | null
          signature_data: string | null
          signature_type: string | null
          signed_at: string | null
          status: string
          submitted_via: string
          tenant_id: string
          updated_at: string
          user_agent: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_listing_id: string | null
          vin: string
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          customer_ip?: string | null
          detail_types?: NonNullable<Json>
          esign_consent?: Json | null
          id?: string
          installs?: NonNullable<Json>
          is_third_party?: boolean
          notes?: string | null
          performer_name?: string | null
          performer_role?: string | null
          photos?: NonNullable<Json>
          provider_company?: string | null
          provider_contact?: string | null
          signature_data?: string | null
          signature_type?: string | null
          signed_at?: string | null
          status?: string
          submitted_via?: string
          tenant_id: string
          updated_at?: string
          user_agent?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin: string
          ymm?: string | null
        }
        Update: {
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          customer_ip?: string | null
          detail_types?: NonNullable<Json>
          esign_consent?: Json | null
          id?: string
          installs?: NonNullable<Json>
          is_third_party?: boolean
          notes?: string | null
          performer_name?: string | null
          performer_role?: string | null
          photos?: NonNullable<Json>
          provider_company?: string | null
          provider_contact?: string | null
          signature_data?: string | null
          signature_type?: string | null
          signed_at?: string | null
          status?: string
          submitted_via?: string
          tenant_id?: string
          updated_at?: string
          user_agent?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin?: string
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "detail_signoffs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "detail_signoffs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "detail_signoffs_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "detail_signoffs_vehicle_listing_id_fkey"
            columns: ["vehicle_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      document_assets: {
        Row: {
          asset_type: string
          byte_size: number | null
          checksum: string | null
          created_at: string
          document_id: string
          document_type: string
          document_version: number
          id: string
          mime_type: string
          storage_bucket: string
          storage_path: string
          tenant_id: string
          updated_at: string
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          asset_type: string
          byte_size?: number | null
          checksum?: string | null
          created_at?: string
          document_id: string
          document_type: string
          document_version?: number
          id?: string
          mime_type: string
          storage_bucket: string
          storage_path: string
          tenant_id: string
          updated_at?: string
          vehicle_id?: string | null
        }
        Update: {
          asset_type?: string
          byte_size?: number | null
          checksum?: string | null
          created_at?: string
          document_id?: string
          document_type?: string
          document_version?: number
          id?: string
          mime_type?: string
          storage_bucket?: string
          storage_path?: string
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "document_assets_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "generated_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_assets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_assets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_assets_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      document_lifecycle_events: {
        Row: {
          actor_id: string | null
          actor_name: string | null
          created_at: string
          event_type: string
          id: string
          metadata: NonNullable<Json>
          occurred_at: string
          source: string | null
          stock: string | null
          tenant_id: string
          vehicle_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          actor_name?: string | null
          created_at?: string
          event_type: string
          id?: string
          metadata?: NonNullable<Json>
          occurred_at?: string
          source?: string | null
          stock?: string | null
          tenant_id: string
          vehicle_id?: string | null
          vin?: string | null
        }
        Update: {
          actor_id?: string | null
          actor_name?: string | null
          created_at?: string
          event_type?: string
          id?: string
          metadata?: NonNullable<Json>
          occurred_at?: string
          source?: string | null
          stock?: string | null
          tenant_id?: string
          vehicle_id?: string | null
          vin?: string | null
        }
        Relationships: []
      }
      email_recipients: {
        Row: {
          created_at: string
          created_by: string | null
          email: string
          id: string
          is_active: boolean
          name: string
          role: string
          store_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          email: string
          id?: string
          is_active?: boolean
          name?: string
          role: string
          store_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          email?: string
          id?: string
          is_active?: boolean
          name?: string
          role?: string
          store_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      evidence_integrity_tables: {
        Row: {
          guarded: boolean
          ledgered: boolean
          mutable_columns: string[]
          nullable_fk_columns: string[]
          purgeable: boolean
          set_once_columns: string[]
          table_name: string
          tenant_column: string
          time_column: string
          vin_column: string | null
        }
        ComputedFields: never
        Insert: {
          guarded?: boolean
          ledgered?: boolean
          mutable_columns?: string[]
          nullable_fk_columns?: string[]
          purgeable?: boolean
          set_once_columns?: string[]
          table_name: string
          tenant_column?: string
          time_column?: string
          vin_column?: string | null
        }
        Update: {
          guarded?: boolean
          ledgered?: boolean
          mutable_columns?: string[]
          nullable_fk_columns?: string[]
          purgeable?: boolean
          set_once_columns?: string[]
          table_name?: string
          tenant_column?: string
          time_column?: string
          vin_column?: string | null
        }
        Relationships: []
      }
      evidence_ledger: {
        Row: {
          backfilled: boolean
          chain_hash: string
          event: string
          prev_hash: string | null
          recorded_at: string
          row_hash: string
          seq: number
          source_id: string
          source_table: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          backfilled?: boolean
          chain_hash: string
          event: string
          prev_hash?: string | null
          recorded_at?: string
          row_hash: string
          seq?: never
          source_id: string
          source_table: string
          tenant_id: string
        }
        Update: {
          backfilled?: boolean
          chain_hash?: string
          event?: string
          prev_hash?: string | null
          recorded_at?: string
          row_hash?: string
          seq?: never
          source_id?: string
          source_table?: string
          tenant_id?: string
        }
        Relationships: []
      }
      evidence_legal_holds: {
        Row: {
          id: string
          placed_at: string
          placed_by: string | null
          reason: string
          release_reason: string | null
          released_at: string | null
          released_by: string | null
          tenant_id: string
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          placed_at?: string
          placed_by?: string | null
          reason: string
          release_reason?: string | null
          released_at?: string | null
          released_by?: string | null
          tenant_id: string
          vin?: string | null
        }
        Update: {
          id?: string
          placed_at?: string
          placed_by?: string | null
          reason?: string
          release_reason?: string | null
          released_at?: string | null
          released_by?: string | null
          tenant_id?: string
          vin?: string | null
        }
        Relationships: []
      }
      evidence_receipts: {
        Row: {
          chain_root: string
          created_at: string
          generated_by: string | null
          id: string
          manifest: NonNullable<Json>
          packet_version: string
          tenant_id: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          chain_root: string
          created_at?: string
          generated_by?: string | null
          id?: string
          manifest: NonNullable<Json>
          packet_version?: string
          tenant_id: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin: string
        }
        Update: {
          chain_root?: string
          created_at?: string
          generated_by?: string | null
          id?: string
          manifest?: NonNullable<Json>
          packet_version?: string
          tenant_id?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "evidence_receipts_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      evidence_retention_policy: {
        Row: {
          retention_years: number
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          retention_years?: number
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          retention_years?: number
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      exception_comments: {
        Row: {
          author: string | null
          body: string
          created_at: string
          exception_id: string
          id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          author?: string | null
          body: string
          created_at?: string
          exception_id: string
          id?: string
          tenant_id: string
        }
        Update: {
          author?: string | null
          body?: string
          created_at?: string
          exception_id?: string
          id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "exception_comments_exception_id_fkey"
            columns: ["exception_id"]
            isOneToOne: false
            referencedRelation: "vehicle_exceptions"
            referencedColumns: ["id"]
          },
        ]
      }
      factory_sticker_records: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          barcode_identity_qa_status: string | null
          barcode_payload: string | null
          canonical_oem_id: string | null
          canonical_passport_url: string | null
          confidence_level: string | null
          created_at: string
          current_document_id: string | null
          detected_make_value: string | null
          generation_fingerprint: string | null
          generation_status: string
          id: string
          last_error: string | null
          logo_asset_id: string | null
          logo_asset_version: string | null
          normalized_data_json: Json | null
          oem_resolution_confidence: string | null
          oem_theme_id: string | null
          oem_theme_version: string | null
          passport_slug: string | null
          published_at: string | null
          qa_metadata: Json | null
          qr_identity_qa_status: string | null
          qr_payload: string | null
          reconciliation_difference: number | null
          reconciliation_status: string | null
          renderer_version: string | null
          review_reason: string | null
          review_required: boolean
          reviewed_at: string | null
          reviewed_by: string | null
          source_classification: string | null
          source_provider: string | null
          template_family_id: string | null
          template_version: string | null
          tenant_id: string
          updated_at: string
          vehicle_id: string
          verification_status: string | null
          vin: string
          visual_qa_status: string | null
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          attempt_count?: number
          barcode_identity_qa_status?: string | null
          barcode_payload?: string | null
          canonical_oem_id?: string | null
          canonical_passport_url?: string | null
          confidence_level?: string | null
          created_at?: string
          current_document_id?: string | null
          detected_make_value?: string | null
          generation_fingerprint?: string | null
          generation_status?: string
          id?: string
          last_error?: string | null
          logo_asset_id?: string | null
          logo_asset_version?: string | null
          normalized_data_json?: Json | null
          oem_resolution_confidence?: string | null
          oem_theme_id?: string | null
          oem_theme_version?: string | null
          passport_slug?: string | null
          published_at?: string | null
          qa_metadata?: Json | null
          qr_identity_qa_status?: string | null
          qr_payload?: string | null
          reconciliation_difference?: number | null
          reconciliation_status?: string | null
          renderer_version?: string | null
          review_reason?: string | null
          review_required?: boolean
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_classification?: string | null
          source_provider?: string | null
          template_family_id?: string | null
          template_version?: string | null
          tenant_id: string
          updated_at?: string
          vehicle_id: string
          verification_status?: string | null
          vin: string
          visual_qa_status?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          attempt_count?: number
          barcode_identity_qa_status?: string | null
          barcode_payload?: string | null
          canonical_oem_id?: string | null
          canonical_passport_url?: string | null
          confidence_level?: string | null
          created_at?: string
          current_document_id?: string | null
          detected_make_value?: string | null
          generation_fingerprint?: string | null
          generation_status?: string
          id?: string
          last_error?: string | null
          logo_asset_id?: string | null
          logo_asset_version?: string | null
          normalized_data_json?: Json | null
          oem_resolution_confidence?: string | null
          oem_theme_id?: string | null
          oem_theme_version?: string | null
          passport_slug?: string | null
          published_at?: string | null
          qa_metadata?: Json | null
          qr_identity_qa_status?: string | null
          qr_payload?: string | null
          reconciliation_difference?: number | null
          reconciliation_status?: string | null
          renderer_version?: string | null
          review_reason?: string | null
          review_required?: boolean
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_classification?: string | null
          source_provider?: string | null
          template_family_id?: string | null
          template_version?: string | null
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string
          verification_status?: string | null
          vin?: string
          visual_qa_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "factory_sticker_records_current_document_id_fkey"
            columns: ["current_document_id"]
            isOneToOne: false
            referencedRelation: "generated_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "factory_sticker_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "factory_sticker_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "factory_sticker_records_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      generated_documents: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          created_at: string
          data_snapshot: NonNullable<Json>
          document_status: string
          document_type: string
          generated_by: string | null
          id: string
          label_mode: string
          last_printed_at: string | null
          online_url: string | null
          pdf_url: string | null
          png_url: string | null
          print_count: number
          printed_at: string | null
          published_at: string | null
          rejected_at: string | null
          rejected_by: string | null
          rejection_reason: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          superseded_at: string | null
          superseded_by: string | null
          template_id: string
          template_version: number | null
          tenant_id: string
          updated_at: string
          vehicle_id: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          data_snapshot?: NonNullable<Json>
          document_status?: string
          document_type: string
          generated_by?: string | null
          id?: string
          label_mode?: string
          last_printed_at?: string | null
          online_url?: string | null
          pdf_url?: string | null
          png_url?: string | null
          print_count?: number
          printed_at?: string | null
          published_at?: string | null
          rejected_at?: string | null
          rejected_by?: string | null
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          superseded_at?: string | null
          superseded_by?: string | null
          template_id: string
          template_version?: number | null
          tenant_id: string
          updated_at?: string
          vehicle_id?: string | null
          version?: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          data_snapshot?: NonNullable<Json>
          document_status?: string
          document_type?: string
          generated_by?: string | null
          id?: string
          label_mode?: string
          last_printed_at?: string | null
          online_url?: string | null
          pdf_url?: string | null
          png_url?: string | null
          print_count?: number
          printed_at?: string | null
          published_at?: string | null
          rejected_at?: string | null
          rejected_by?: string | null
          rejection_reason?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          superseded_at?: string | null
          superseded_by?: string | null
          template_id?: string
          template_version?: number | null
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "generated_documents_superseded_by_fkey"
            columns: ["superseded_by"]
            isOneToOne: false
            referencedRelation: "generated_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      get_ready_episode_history: {
        Row: {
          created_at: string
          get_ready_record_id: string
          id: string
          new_instance_id: string
          opened_reason: string | null
          prior_instance_id: string | null
          snapshot: NonNullable<Json>
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          get_ready_record_id: string
          id?: string
          new_instance_id: string
          opened_reason?: string | null
          prior_instance_id?: string | null
          snapshot: NonNullable<Json>
          tenant_id: string
          vin: string
        }
        Update: {
          created_at?: string
          get_ready_record_id?: string
          id?: string
          new_instance_id?: string
          opened_reason?: string | null
          prior_instance_id?: string | null
          snapshot?: NonNullable<Json>
          tenant_id?: string
          vin?: string
        }
        Relationships: []
      }
      get_ready_holds: {
        Row: {
          expected_by: string | null
          id: string
          kind: string
          placed_at: string
          placed_by: string | null
          reason: string
          release_note: string | null
          released_at: string | null
          released_by: string | null
          task_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          expected_by?: string | null
          id?: string
          kind: string
          placed_at?: string
          placed_by?: string | null
          reason: string
          release_note?: string | null
          released_at?: string | null
          released_by?: string | null
          task_id: string
          tenant_id: string
        }
        Update: {
          expected_by?: string | null
          id?: string
          kind?: string
          placed_at?: string
          placed_by?: string | null
          reason?: string
          release_note?: string | null
          released_at?: string | null
          released_by?: string | null
          task_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "get_ready_holds_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "get_ready_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      get_ready_invoices: {
        Row: {
          created_at: string
          created_by: string | null
          get_ready_record_id: string
          id: string
          invoice_number: string
          invoiced_at: string
          line_items: NonNullable<Json>
          paid_at: string | null
          ro_number: string
          status: string
          stock_number: string
          tenant_id: string
          total: number
          updated_at: string
          vin: string
          ymm: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          get_ready_record_id: string
          id?: string
          invoice_number: string
          invoiced_at?: string
          line_items?: NonNullable<Json>
          paid_at?: string | null
          ro_number?: string
          status?: string
          stock_number?: string
          tenant_id: string
          total?: number
          updated_at?: string
          vin: string
          ymm?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          get_ready_record_id?: string
          id?: string
          invoice_number?: string
          invoiced_at?: string
          line_items?: NonNullable<Json>
          paid_at?: string | null
          ro_number?: string
          status?: string
          stock_number?: string
          tenant_id?: string
          total?: number
          updated_at?: string
          vin?: string
          ymm?: string
        }
        Relationships: [
          {
            foreignKeyName: "get_ready_invoices_get_ready_record_id_fkey"
            columns: ["get_ready_record_id"]
            isOneToOne: false
            referencedRelation: "get_ready_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "get_ready_invoices_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "get_ready_invoices_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      get_ready_nudge_log: {
        Row: {
          id: string
          recipient_count: number | null
          sent_at: string
          stuck_count: number | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          recipient_count?: number | null
          sent_at?: string
          stuck_count?: number | null
          tenant_id: string
        }
        Update: {
          id?: string
          recipient_count?: number | null
          sent_at?: string
          stuck_count?: number | null
          tenant_id?: string
        }
        Relationships: []
      }
      get_ready_policies: {
        Row: {
          business_hours: NonNullable<Json>
          department_assignees: NonNullable<Json>
          escalation: NonNullable<Json>
          holidays: string[]
          install_before_delivery: boolean
          targets: NonNullable<Json>
          tenant_id: string
          timezone: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          business_hours?: NonNullable<Json>
          department_assignees?: NonNullable<Json>
          escalation?: NonNullable<Json>
          holidays?: string[]
          install_before_delivery?: boolean
          targets?: NonNullable<Json>
          tenant_id: string
          timezone?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          business_hours?: NonNullable<Json>
          department_assignees?: NonNullable<Json>
          escalation?: NonNullable<Json>
          holidays?: string[]
          install_before_delivery?: boolean
          targets?: NonNullable<Json>
          tenant_id?: string
          timezone?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      get_ready_policy_events: {
        Row: {
          actor: string | null
          after: NonNullable<Json>
          before: Json | null
          created_at: string
          id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          after: NonNullable<Json>
          before?: Json | null
          created_at?: string
          id?: string
          tenant_id: string
        }
        Update: {
          actor?: string | null
          after?: NonNullable<Json>
          before?: Json | null
          created_at?: string
          id?: string
          tenant_id?: string
        }
        Relationships: []
      }
      get_ready_records: {
        Row: {
          accessories_to_install: NonNullable<Json>
          acquired_date: string | null
          assigned_technician: string
          autocurb_inspection_id: string | null
          condition: string
          created_at: string
          created_by: string
          delivery_target: string | null
          get_ready_complete_date: string | null
          get_ready_start_date: string | null
          id: string
          inspection_by: string | null
          inspection_complete: boolean
          inspection_date: string | null
          inspection_form_type: string | null
          inspection_required: boolean
          inspection_signature_data: string | null
          inventory_date: string | null
          items: NonNullable<Json>
          priority: string | null
          reconciled_at: string | null
          reconciliation_note: string | null
          reconciliation_state: string | null
          ro_number: string
          service_advisor: string
          status: string
          stock_number: string
          store_id: string | null
          tenant_id: string
          updated_at: string
          vehicle_file_id: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string
          ymm: string
        }
        ComputedFields: never
        Insert: {
          accessories_to_install?: NonNullable<Json>
          acquired_date?: string | null
          assigned_technician?: string
          autocurb_inspection_id?: string | null
          condition?: string
          created_at?: string
          created_by?: string
          delivery_target?: string | null
          get_ready_complete_date?: string | null
          get_ready_start_date?: string | null
          id?: string
          inspection_by?: string | null
          inspection_complete?: boolean
          inspection_date?: string | null
          inspection_form_type?: string | null
          inspection_required?: boolean
          inspection_signature_data?: string | null
          inventory_date?: string | null
          items?: NonNullable<Json>
          priority?: string | null
          reconciled_at?: string | null
          reconciliation_note?: string | null
          reconciliation_state?: string | null
          ro_number?: string
          service_advisor?: string
          status?: string
          stock_number?: string
          store_id?: string | null
          tenant_id: string
          updated_at?: string
          vehicle_file_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin: string
          ymm?: string
        }
        Update: {
          accessories_to_install?: NonNullable<Json>
          acquired_date?: string | null
          assigned_technician?: string
          autocurb_inspection_id?: string | null
          condition?: string
          created_at?: string
          created_by?: string
          delivery_target?: string | null
          get_ready_complete_date?: string | null
          get_ready_start_date?: string | null
          id?: string
          inspection_by?: string | null
          inspection_complete?: boolean
          inspection_date?: string | null
          inspection_form_type?: string | null
          inspection_required?: boolean
          inspection_signature_data?: string | null
          inventory_date?: string | null
          items?: NonNullable<Json>
          priority?: string | null
          reconciled_at?: string | null
          reconciliation_note?: string | null
          reconciliation_state?: string | null
          ro_number?: string
          service_advisor?: string
          status?: string
          stock_number?: string
          store_id?: string | null
          tenant_id?: string
          updated_at?: string
          vehicle_file_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string
          ymm?: string
        }
        Relationships: [
          {
            foreignKeyName: "get_ready_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "get_ready_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "get_ready_records_vehicle_file_id_fkey"
            columns: ["vehicle_file_id"]
            isOneToOne: false
            referencedRelation: "vehicle_files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "get_ready_records_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      get_ready_task_events: {
        Row: {
          actor: string | null
          created_at: string
          detail: NonNullable<Json>
          event: string
          from_user: string | null
          id: string
          reason: string | null
          task_id: string
          tenant_id: string
          to_user: string | null
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          event: string
          from_user?: string | null
          id?: string
          reason?: string | null
          task_id: string
          tenant_id: string
          to_user?: string | null
        }
        Update: {
          actor?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          event?: string
          from_user?: string | null
          id?: string
          reason?: string | null
          task_id?: string
          tenant_id?: string
          to_user?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "get_ready_task_events_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "get_ready_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      get_ready_tasks: {
        Row: {
          assigned_at: string | null
          assignment_source: string
          clock_basis: string
          completed_at: string | null
          created_at: string
          department: string
          due_at: string
          escalated_at: string | null
          escalation_level: number
          get_ready_record_id: string
          held_minutes: number
          held_since: string | null
          id: string
          owner_user_id: string | null
          reassigned_count: number
          service_request_id: string | null
          started_at: string | null
          superseded_at: string | null
          target_hours: number | null
          tenant_id: string
          updated_at: string
          vehicle_instance_id: string | null
          vin: string
          waiting_on: string | null
          get_ready_can_act_on_task: boolean | null
        }
        ComputedFields: "get_ready_can_act_on_task"
        Insert: {
          assigned_at?: string | null
          assignment_source?: string
          clock_basis?: string
          completed_at?: string | null
          created_at?: string
          department: string
          due_at: string
          escalated_at?: string | null
          escalation_level?: number
          get_ready_record_id: string
          held_minutes?: number
          held_since?: string | null
          id?: string
          owner_user_id?: string | null
          reassigned_count?: number
          service_request_id?: string | null
          started_at?: string | null
          superseded_at?: string | null
          target_hours?: number | null
          tenant_id: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vin: string
          waiting_on?: string | null
        }
        Update: {
          assigned_at?: string | null
          assignment_source?: string
          clock_basis?: string
          completed_at?: string | null
          created_at?: string
          department?: string
          due_at?: string
          escalated_at?: string | null
          escalation_level?: number
          get_ready_record_id?: string
          held_minutes?: number
          held_since?: string | null
          id?: string
          owner_user_id?: string | null
          reassigned_count?: number
          service_request_id?: string | null
          started_at?: string | null
          superseded_at?: string | null
          target_hours?: number | null
          tenant_id?: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vin?: string
          waiting_on?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "get_ready_tasks_get_ready_record_id_fkey"
            columns: ["get_ready_record_id"]
            isOneToOne: false
            referencedRelation: "get_ready_records"
            referencedColumns: ["id"]
          },
        ]
      }
      getready_notification_deliveries: {
        Row: {
          attempt_id: string
          claimed_at: string
          created_by: string | null
          dept: string
          error: string | null
          finished_at: string | null
          id: string
          provider_status: number | null
          recipient_hint: string
          recipient_key: string
          recipient_label: string | null
          recipient_ref: string | null
          status: string
          tenant_id: string
          vehicle_instance_id: string | null
          vin: string
          work_order_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          claimed_at?: string
          created_by?: string | null
          dept: string
          error?: string | null
          finished_at?: string | null
          id?: string
          provider_status?: number | null
          recipient_hint: string
          recipient_key: string
          recipient_label?: string | null
          recipient_ref?: string | null
          status?: string
          tenant_id: string
          vehicle_instance_id?: string | null
          vin: string
          work_order_id: string
        }
        Update: {
          attempt_id?: string
          claimed_at?: string
          created_by?: string | null
          dept?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          provider_status?: number | null
          recipient_hint?: string
          recipient_key?: string
          recipient_label?: string | null
          recipient_ref?: string | null
          status?: string
          tenant_id?: string
          vehicle_instance_id?: string | null
          vin?: string
          work_order_id?: string
        }
        Relationships: []
      }
      handoff_tokens: {
        Row: {
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          intent: string
          payload: NonNullable<Json>
          source_app: string
          target_app: string
          tenant_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          intent?: string
          payload?: NonNullable<Json>
          source_app: string
          target_app: string
          tenant_id?: string | null
          user_id?: string | null
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          intent?: string
          payload?: NonNullable<Json>
          source_app?: string
          target_app?: string
          tenant_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "handoff_tokens_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "handoff_tokens_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      inspection_evidence: {
        Row: {
          created_at: string
          evidence_refs: string[]
          id: string
          inspected_at: string | null
          instance_id: string | null
          measurements: NonNullable<Json>
          odometer_miles: number | null
          odometer_unit: string | null
          revoked_at: string | null
          service_visit_id: string | null
          source_app: string
          source_record_id: string
          source_version: number
          technician_verified: boolean
          tenant_id: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string | null
          visibility: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          evidence_refs?: string[]
          id?: string
          inspected_at?: string | null
          instance_id?: string | null
          measurements?: NonNullable<Json>
          odometer_miles?: number | null
          odometer_unit?: string | null
          revoked_at?: string | null
          service_visit_id?: string | null
          source_app: string
          source_record_id: string
          source_version: number
          technician_verified?: boolean
          tenant_id: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
          visibility?: string
        }
        Update: {
          created_at?: string
          evidence_refs?: string[]
          id?: string
          inspected_at?: string | null
          instance_id?: string | null
          measurements?: NonNullable<Json>
          odometer_miles?: number | null
          odometer_unit?: string | null
          revoked_at?: string | null
          service_visit_id?: string | null
          source_app?: string
          source_record_id?: string
          source_version?: number
          technician_verified?: boolean
          tenant_id?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "inspection_evidence_instance_restrict_fkey"
            columns: ["instance_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "inspection_evidence_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inspection_evidence_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inspection_evidence_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inspection_evidence_vin_fkey"
            columns: ["vin"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["vin"]
          },
          {
            foreignKeyName: "inspection_evidence_visit_fkey"
            columns: ["service_visit_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "service_visits"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      install_proofs: {
        Row: {
          created_at: string
          id: string
          installed_at: string | null
          installer_company: string | null
          installer_ip: string | null
          installer_name: string | null
          installer_signature_data: string | null
          installer_signature_type: string | null
          is_verified: boolean | null
          notes: string | null
          photo_path: string | null
          product_id: string | null
          product_name: string | null
          review_reason: string | null
          review_state: string
          reviewed_at: string | null
          reviewed_by: string | null
          server_ip: string | null
          server_ip_source: string | null
          source: string | null
          tenant_id: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_vin: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          installed_at?: string | null
          installer_company?: string | null
          installer_ip?: string | null
          installer_name?: string | null
          installer_signature_data?: string | null
          installer_signature_type?: string | null
          is_verified?: never
          notes?: string | null
          photo_path?: string | null
          product_id?: string | null
          product_name?: string | null
          review_reason?: string | null
          review_state?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          server_ip?: string | null
          server_ip_source?: string | null
          source?: string | null
          tenant_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_vin: string
          verified_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          installed_at?: string | null
          installer_company?: string | null
          installer_ip?: string | null
          installer_name?: string | null
          installer_signature_data?: string | null
          installer_signature_type?: string | null
          is_verified?: never
          notes?: string | null
          photo_path?: string | null
          product_id?: string | null
          product_name?: string | null
          review_reason?: string | null
          review_state?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          server_ip?: string | null
          server_ip_source?: string | null
          source?: string | null
          tenant_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_vin?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "install_proofs_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      installer_contacts: {
        Row: {
          active: boolean
          company: string
          created_at: string
          email: string | null
          id: string
          phone: string | null
          product: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          company: string
          created_at?: string
          email?: string | null
          id?: string
          phone?: string | null
          product?: string | null
          tenant_id: string
        }
        Update: {
          active?: boolean
          company?: string
          created_at?: string
          email?: string | null
          id?: string
          phone?: string | null
          product?: string | null
          tenant_id?: string
        }
        Relationships: []
      }
      instant_vin_admin_write_marks: {
        Row: {
          at: string
          rpc: string
          txid: number
        }
        ComputedFields: never
        Insert: {
          at?: string
          rpc: string
          txid: number
        }
        Update: {
          at?: string
          rpc?: string
          txid?: number
        }
        Relationships: []
      }
      instant_vin_authorization: {
        Row: {
          daily_pull_cap: number
          emergency_at: string | null
          emergency_note: string | null
          emergency_stop: boolean
          enabled: boolean
          id: number
          monthly_pull_cap: number
          note: string | null
          pending_timeout_seconds: number
          per_tenant_monthly_cap: number
          product_autofilm: boolean
          product_autolabels: boolean
          reuse_window_seconds: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          daily_pull_cap?: number
          emergency_at?: string | null
          emergency_note?: string | null
          emergency_stop?: boolean
          enabled?: boolean
          id?: number
          monthly_pull_cap?: number
          note?: string | null
          pending_timeout_seconds?: number
          per_tenant_monthly_cap?: number
          product_autofilm?: boolean
          product_autolabels?: boolean
          reuse_window_seconds?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          daily_pull_cap?: number
          emergency_at?: string | null
          emergency_note?: string | null
          emergency_stop?: boolean
          enabled?: boolean
          id?: number
          monthly_pull_cap?: number
          note?: string | null
          pending_timeout_seconds?: number
          per_tenant_monthly_cap?: number
          product_autofilm?: boolean
          product_autolabels?: boolean
          reuse_window_seconds?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      instant_vin_authorization_audit: {
        Row: {
          at: string
          changed_by: string | null
          db_role: string | null
          id: number
          jwt_sub: string | null
          new_row: Json | null
          old_row: Json | null
          row_key: string
          table_name: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          changed_by?: string | null
          db_role?: string | null
          id?: never
          jwt_sub?: string | null
          new_row?: Json | null
          old_row?: Json | null
          row_key: string
          table_name: string
        }
        Update: {
          at?: string
          changed_by?: string | null
          db_role?: string | null
          id?: never
          jwt_sub?: string | null
          new_row?: Json | null
          old_row?: Json | null
          row_key?: string
          table_name?: string
        }
        Relationships: []
      }
      instant_vin_claims: {
        Row: {
          actor_rep_id: string | null
          actor_rooftop_id: string | null
          at: string
          decision: string
          http_status: number | null
          id: number
          latency_ms: number | null
          legacy_pull_id: number | null
          provider_event_id: number | null
          repurchase_confirmed: boolean
          request_id: string | null
          requested_via: string
          settled_at: string | null
          settled_by: string | null
          status: string
          store_id: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          actor_rep_id?: string | null
          actor_rooftop_id?: string | null
          at?: string
          decision: string
          http_status?: number | null
          id?: never
          latency_ms?: number | null
          legacy_pull_id?: number | null
          provider_event_id?: number | null
          repurchase_confirmed?: boolean
          request_id?: string | null
          requested_via: string
          settled_at?: string | null
          settled_by?: string | null
          status: string
          store_id?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          actor_rep_id?: string | null
          actor_rooftop_id?: string | null
          at?: string
          decision?: string
          http_status?: number | null
          id?: never
          latency_ms?: number | null
          legacy_pull_id?: number | null
          provider_event_id?: number | null
          repurchase_confirmed?: boolean
          request_id?: string | null
          requested_via?: string
          settled_at?: string | null
          settled_by?: string | null
          status?: string
          store_id?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "instant_vin_claims_legacy_pull_id_fkey"
            columns: ["legacy_pull_id"]
            isOneToOne: false
            referencedRelation: "instant_vin_pulls"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_claims_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_claims_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_claims_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      instant_vin_pull_approvals: {
        Row: {
          consumed_at: string | null
          consumed_claim_id: number | null
          expires_at: string
          granted_at: string
          granted_by: string
          id: number
          note: string | null
          revoked_at: string | null
          revoked_by: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          consumed_at?: string | null
          consumed_claim_id?: number | null
          expires_at: string
          granted_at?: string
          granted_by: string
          id?: never
          note?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          consumed_at?: string | null
          consumed_claim_id?: number | null
          expires_at?: string
          granted_at?: string
          granted_by?: string
          id?: never
          note?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "instant_vin_pull_approvals_consumed_claim_id_fkey"
            columns: ["consumed_claim_id"]
            isOneToOne: false
            referencedRelation: "instant_vin_claims"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_pull_approvals_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_pull_approvals_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      instant_vin_pulls: {
        Row: {
          at: string
          id: number
          requested_via: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: never
          requested_via: string
          tenant_id: string
          vin: string
        }
        Update: {
          at?: string
          id?: never
          requested_via?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "instant_vin_pulls_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_pulls_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      instant_vin_request_metrics: {
        Row: {
          at: string
          decode_ms: number | null
          decoded: boolean
          enrich_ms: number | null
          id: number
          reason: string | null
          render_ms: number | null
          reused_session: boolean
          state: string
          tenant_id: string | null
          total_ms: number
          want: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          decode_ms?: number | null
          decoded?: boolean
          enrich_ms?: number | null
          id?: never
          reason?: string | null
          render_ms?: number | null
          reused_session?: boolean
          state: string
          tenant_id?: string | null
          total_ms: number
          want: string
        }
        Update: {
          at?: string
          decode_ms?: number | null
          decoded?: boolean
          enrich_ms?: number | null
          id?: never
          reason?: string | null
          render_ms?: number | null
          reused_session?: boolean
          state?: string
          tenant_id?: string | null
          total_ms?: number
          want?: string
        }
        Relationships: []
      }
      instant_vin_store_authorization: {
        Row: {
          autofilm_enabled: boolean
          daily_cap: number
          enabled: boolean
          monthly_cap: number
          note: string | null
          store_id: string
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          autofilm_enabled?: boolean
          daily_cap?: number
          enabled?: boolean
          monthly_cap?: number
          note?: string | null
          store_id: string
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          autofilm_enabled?: boolean
          daily_cap?: number
          enabled?: boolean
          monthly_cap?: number
          note?: string | null
          store_id?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instant_vin_store_authorization_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: true
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_store_authorization_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_store_authorization_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      instant_vin_tenant_authorization: {
        Row: {
          approval_mode: string
          autofilm_enabled: boolean
          autofilm_rooftop_id: string | null
          daily_cap: number
          enabled: boolean
          monthly_cap: number
          note: string | null
          per_employee_daily_cap: number
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          approval_mode?: string
          autofilm_enabled?: boolean
          autofilm_rooftop_id?: string | null
          daily_cap?: number
          enabled?: boolean
          monthly_cap?: number
          note?: string | null
          per_employee_daily_cap?: number
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          approval_mode?: string
          autofilm_enabled?: boolean
          autofilm_rooftop_id?: string | null
          daily_cap?: number
          enabled?: boolean
          monthly_cap?: number
          note?: string | null
          per_employee_daily_cap?: number
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "instant_vin_tenant_authorization_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "instant_vin_tenant_authorization_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_connection_keys: {
        Row: {
          connection_id: string
          created_at: string
          id: string
          key_id: string
          not_after: string | null
          revoked_at: string | null
          status: string
          vault_secret_name: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          created_at?: string
          id?: string
          key_id: string
          not_after?: string | null
          revoked_at?: string | null
          status?: string
          vault_secret_name: string
        }
        Update: {
          connection_id?: string
          created_at?: string
          id?: string
          key_id?: string
          not_after?: string | null
          revoked_at?: string | null
          status?: string
          vault_secret_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_connection_keys_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "integration_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_connections: {
        Row: {
          adapter: string
          app: string
          created_at: string
          created_by: string | null
          display_name: string
          endpoint_url: string | null
          external_rooftop_ref: string | null
          id: string
          last_error_at: string | null
          last_error_code: string | null
          last_success_at: string | null
          scopes: string[]
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          adapter?: string
          app: string
          created_at?: string
          created_by?: string | null
          display_name: string
          endpoint_url?: string | null
          external_rooftop_ref?: string | null
          id?: string
          last_error_at?: string | null
          last_error_code?: string | null
          last_success_at?: string | null
          scopes?: string[]
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          adapter?: string
          app?: string
          created_at?: string
          created_by?: string | null
          display_name?: string
          endpoint_url?: string | null
          external_rooftop_ref?: string | null
          id?: string
          last_error_at?: string | null
          last_error_code?: string | null
          last_success_at?: string | null
          scopes?: string[]
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_connections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_connections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_direction_flags: {
        Row: {
          direction: string
          enabled: boolean
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          direction: string
          enabled?: boolean
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          direction?: string
          enabled?: boolean
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_direction_flags_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_direction_flags_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_inbox: {
        Row: {
          adapter: string
          applied_at: string | null
          attempts: number
          claimed_until: string | null
          connection_id: string
          envelope: NonNullable<Json>
          event_id: string
          event_type: string
          id: string
          idempotency_key: string
          next_attempt_at: string
          outcome_code: string | null
          payload_checksum: string
          producer: string
          received_at: string
          requested_visibility: string
          schema_version: string
          source_record_id: string
          source_version: number
          status: string
          tenant_id: string
          vin: string | null
          visibility: string
        }
        ComputedFields: never
        Insert: {
          adapter?: string
          applied_at?: string | null
          attempts?: number
          claimed_until?: string | null
          connection_id: string
          envelope: NonNullable<Json>
          event_id: string
          event_type: string
          id?: string
          idempotency_key: string
          next_attempt_at?: string
          outcome_code?: string | null
          payload_checksum: string
          producer: string
          received_at?: string
          requested_visibility?: string
          schema_version: string
          source_record_id: string
          source_version: number
          status?: string
          tenant_id: string
          vin?: string | null
          visibility?: string
        }
        Update: {
          adapter?: string
          applied_at?: string | null
          attempts?: number
          claimed_until?: string | null
          connection_id?: string
          envelope?: NonNullable<Json>
          event_id?: string
          event_type?: string
          id?: string
          idempotency_key?: string
          next_attempt_at?: string
          outcome_code?: string | null
          payload_checksum?: string
          producer?: string
          received_at?: string
          requested_visibility?: string
          schema_version?: string
          source_record_id?: string
          source_version?: number
          status?: string
          tenant_id?: string
          vin?: string | null
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_inbox_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "integration_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_inbox_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_inbox_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_outbox: {
        Row: {
          attempts: number
          connection_id: string
          created_at: string
          delivered_at: string | null
          envelope: NonNullable<Json>
          event_id: string
          event_type: string
          id: string
          last_error_code: string | null
          next_attempt_at: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          connection_id: string
          created_at?: string
          delivered_at?: string | null
          envelope: NonNullable<Json>
          event_id: string
          event_type: string
          id?: string
          last_error_code?: string | null
          next_attempt_at?: string
          status?: string
          tenant_id: string
        }
        Update: {
          attempts?: number
          connection_id?: string
          created_at?: string
          delivered_at?: string | null
          envelope?: NonNullable<Json>
          event_id?: string
          event_type?: string
          id?: string
          last_error_code?: string | null
          next_attempt_at?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_outbox_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "integration_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_outbox_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_outbox_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_source_versions: {
        Row: {
          connection_id: string
          latest_version: number
          source_record_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          latest_version: number
          source_record_id: string
          updated_at?: string
        }
        Update: {
          connection_id?: string
          latest_version?: number
          source_record_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_source_versions_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "integration_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_timing: {
        Row: {
          delivery_grace_minutes: number
          enrichment_cron: string | null
          enrichment_mode: string
          expected_delivery_cron: string | null
          expected_delivery_tz: string | null
          import_cron: string | null
          import_mode: string
          integration: string
          integration_key: string
          note: string | null
          reconciliation_cron: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          delivery_grace_minutes?: number
          enrichment_cron?: string | null
          enrichment_mode?: string
          expected_delivery_cron?: string | null
          expected_delivery_tz?: string | null
          import_cron?: string | null
          import_mode?: string
          integration: string
          integration_key: string
          note?: string | null
          reconciliation_cron?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          delivery_grace_minutes?: number
          enrichment_cron?: string | null
          enrichment_mode?: string
          expected_delivery_cron?: string | null
          expected_delivery_tz?: string | null
          import_cron?: string | null
          import_mode?: string
          integration?: string
          integration_key?: string
          note?: string | null
          reconciliation_cron?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      inventory_dedupe_batch_items: {
        Row: {
          batch_id: string
          error: string | null
          finished_at: string | null
          operation_id: string | null
          position: number
          preview_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          batch_id: string
          error?: string | null
          finished_at?: string | null
          operation_id?: string | null
          position: number
          preview_id: string
          status?: string
        }
        Update: {
          batch_id?: string
          error?: string | null
          finished_at?: string | null
          operation_id?: string | null
          position?: number
          preview_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_dedupe_batch_items_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "inventory_dedupe_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_dedupe_batch_items_preview_id_fkey"
            columns: ["preview_id"]
            isOneToOne: false
            referencedRelation: "inventory_dedupe_previews"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_dedupe_batches: {
        Row: {
          created_at: string
          created_by: string | null
          group_id: string
          id: string
          status: string
          stop_reason: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          group_id: string
          id?: string
          status?: string
          stop_reason?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          group_id?: string
          id?: string
          status?: string
          stop_reason?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      inventory_dedupe_candidates: {
        Row: {
          disposition: string
          first_seen_at: string
          group_id: string
          id: string
          kind: string
          last_checked_at: string
          reasons: string[]
          resolved_at: string | null
          status: string
          store_id: string | null
          summary: NonNullable<Json>
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          disposition: string
          first_seen_at?: string
          group_id: string
          id?: string
          kind: string
          last_checked_at?: string
          reasons?: string[]
          resolved_at?: string | null
          status?: string
          store_id?: string | null
          summary?: NonNullable<Json>
          tenant_id: string
          vin: string
        }
        Update: {
          disposition?: string
          first_seen_at?: string
          group_id?: string
          id?: string
          kind?: string
          last_checked_at?: string
          reasons?: string[]
          resolved_at?: string | null
          status?: string
          store_id?: string | null
          summary?: NonNullable<Json>
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_dedupe_candidates_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "dealer_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_dedupe_candidates_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_dedupe_controls: {
        Row: {
          approval_ttl_minutes: number
          auto_reconcile_enabled: boolean
          detection_enabled: boolean
          emergency_stop: boolean
          id: number
          limits_approved_at: string | null
          limits_approved_by: string | null
          max_failures: number
          max_sets_per_run: number
          max_store_share_pct: number
          max_unresolved_conflicts: number
          preview_ttl_minutes: number
          purge_enabled: boolean
          reason: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          approval_ttl_minutes?: number
          auto_reconcile_enabled?: boolean
          detection_enabled?: boolean
          emergency_stop?: boolean
          id?: number
          limits_approved_at?: string | null
          limits_approved_by?: string | null
          max_failures?: number
          max_sets_per_run?: number
          max_store_share_pct?: number
          max_unresolved_conflicts?: number
          preview_ttl_minutes?: number
          purge_enabled?: boolean
          reason?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          approval_ttl_minutes?: number
          auto_reconcile_enabled?: boolean
          detection_enabled?: boolean
          emergency_stop?: boolean
          id?: number
          limits_approved_at?: string | null
          limits_approved_by?: string | null
          max_failures?: number
          max_sets_per_run?: number
          max_store_share_pct?: number
          max_unresolved_conflicts?: number
          preview_ttl_minutes?: number
          purge_enabled?: boolean
          reason?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      inventory_dedupe_dependency_registry: {
        Row: {
          class: string
          column_name: string
          filter_sql: string | null
          key_kind: string
          label: string
          table_name: string
        }
        ComputedFields: never
        Insert: {
          class: string
          column_name: string
          filter_sql?: string | null
          key_kind: string
          label: string
          table_name: string
        }
        Update: {
          class?: string
          column_name?: string
          filter_sql?: string | null
          key_kind?: string
          label?: string
          table_name?: string
        }
        Relationships: []
      }
      inventory_dedupe_operations: {
        Row: {
          action: string | null
          actor: string | null
          after_state: Json | null
          batch_id: string | null
          before_state: Json | null
          created_at: string
          group_id: string | null
          id: string
          idempotency_key: string
          kind: string
          policy_version: string | null
          preview_id: string | null
          reason: string | null
          result: NonNullable<Json>
          status: string
          store_id: string | null
          tenant_id: string | null
          undo_of: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          action?: string | null
          actor?: string | null
          after_state?: Json | null
          batch_id?: string | null
          before_state?: Json | null
          created_at?: string
          group_id?: string | null
          id?: string
          idempotency_key: string
          kind: string
          policy_version?: string | null
          preview_id?: string | null
          reason?: string | null
          result?: NonNullable<Json>
          status: string
          store_id?: string | null
          tenant_id?: string | null
          undo_of?: string | null
          vin?: string | null
        }
        Update: {
          action?: string | null
          actor?: string | null
          after_state?: Json | null
          batch_id?: string | null
          before_state?: Json | null
          created_at?: string
          group_id?: string | null
          id?: string
          idempotency_key?: string
          kind?: string
          policy_version?: string | null
          preview_id?: string | null
          reason?: string | null
          result?: NonNullable<Json>
          status?: string
          store_id?: string | null
          tenant_id?: string | null
          undo_of?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_dedupe_operations_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "inventory_dedupe_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_dedupe_operations_preview_id_fkey"
            columns: ["preview_id"]
            isOneToOne: false
            referencedRelation: "inventory_dedupe_previews"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_dedupe_operations_undo_of_fkey"
            columns: ["undo_of"]
            isOneToOne: false
            referencedRelation: "inventory_dedupe_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_dedupe_previews: {
        Row: {
          action: string
          applied_operation_id: string | null
          approval_expires_at: string | null
          approved_at: string | null
          approved_by: string | null
          candidate_id: string | null
          created_at: string
          created_by: string | null
          disposition: string
          expires_at: string
          fingerprint: string
          group_id: string
          id: string
          kind: string
          plan: NonNullable<Json>
          plan_sha256: string
          policy_version: string
          status: string
          status_reason: string | null
          store_id: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          action: string
          applied_operation_id?: string | null
          approval_expires_at?: string | null
          approved_at?: string | null
          approved_by?: string | null
          candidate_id?: string | null
          created_at?: string
          created_by?: string | null
          disposition: string
          expires_at: string
          fingerprint: string
          group_id: string
          id?: string
          kind: string
          plan: NonNullable<Json>
          plan_sha256: string
          policy_version: string
          status?: string
          status_reason?: string | null
          store_id?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          action?: string
          applied_operation_id?: string | null
          approval_expires_at?: string | null
          approved_at?: string | null
          approved_by?: string | null
          candidate_id?: string | null
          created_at?: string
          created_by?: string | null
          disposition?: string
          expires_at?: string
          fingerprint?: string
          group_id?: string
          id?: string
          kind?: string
          plan?: NonNullable<Json>
          plan_sha256?: string
          policy_version?: string
          status?: string
          status_reason?: string | null
          store_id?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_dedupe_previews_candidate_id_fkey"
            columns: ["candidate_id"]
            isOneToOne: false
            referencedRelation: "inventory_dedupe_candidates"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_dedupe_store_controls: {
        Row: {
          paused: boolean
          reason: string | null
          store_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          paused?: boolean
          reason?: string | null
          store_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          paused?: boolean
          reason?: string | null
          store_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_dedupe_store_controls_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: true
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_feed_bindings: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          created_at: string
          disabled_at: string | null
          disabled_by: string | null
          id: string
          identity_acknowledged: Json | null
          note: string | null
          path: string
          proposed_at: string | null
          proposed_by: string | null
          provider: string
          status: string
          tenant_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          disabled_at?: string | null
          disabled_by?: string | null
          id?: string
          identity_acknowledged?: Json | null
          note?: string | null
          path: string
          proposed_at?: string | null
          proposed_by?: string | null
          provider?: string
          status?: string
          tenant_id?: string | null
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          disabled_at?: string | null
          disabled_by?: string | null
          id?: string
          identity_acknowledged?: Json | null
          note?: string | null
          path?: string
          proposed_at?: string | null
          proposed_by?: string | null
          provider?: string
          status?: string
          tenant_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_feed_bindings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_feed_bindings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_feed_controls: {
        Row: {
          emergency_stop: boolean
          id: number
          ingestion_paused: boolean
          reason: string | null
          reconcile_enabled: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          emergency_stop?: boolean
          id?: number
          ingestion_paused?: boolean
          reason?: string | null
          reconcile_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          emergency_stop?: boolean
          id?: number
          ingestion_paused?: boolean
          reason?: string | null
          reconcile_enabled?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      inventory_feed_events: {
        Row: {
          action: string
          applied_as_latest: boolean
          destination: string | null
          digest: string
          event_at: string | null
          file_id: string | null
          id: string
          path: string
          provider: string
          received_at: string
          size: number | null
        }
        ComputedFields: never
        Insert: {
          action: string
          applied_as_latest?: boolean
          destination?: string | null
          digest: string
          event_at?: string | null
          file_id?: string | null
          id?: string
          path: string
          provider?: string
          received_at?: string
          size?: number | null
        }
        Update: {
          action?: string
          applied_as_latest?: boolean
          destination?: string | null
          digest?: string
          event_at?: string | null
          file_id?: string | null
          id?: string
          path?: string
          provider?: string
          received_at?: string
          size?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_feed_events_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "inventory_feed_files"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_feed_files: {
        Row: {
          created_at: string
          discovered_at: string | null
          id: string
          last_content_sha256: string | null
          last_run_id: string | null
          latest_action: string | null
          latest_event_at: string | null
          latest_event_size: number | null
          latest_notified_at: string | null
          path: string
          provider: string
          quarantine_reason: string | null
          remote_checksum: string | null
          remote_mtime: string | null
          remote_size: number | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          discovered_at?: string | null
          id?: string
          last_content_sha256?: string | null
          last_run_id?: string | null
          latest_action?: string | null
          latest_event_at?: string | null
          latest_event_size?: number | null
          latest_notified_at?: string | null
          path: string
          provider?: string
          quarantine_reason?: string | null
          remote_checksum?: string | null
          remote_mtime?: string | null
          remote_size?: number | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          discovered_at?: string | null
          id?: string
          last_content_sha256?: string | null
          last_run_id?: string | null
          latest_action?: string | null
          latest_event_at?: string | null
          latest_event_size?: number | null
          latest_notified_at?: string | null
          path?: string
          provider?: string
          quarantine_reason?: string | null
          remote_checksum?: string | null
          remote_mtime?: string | null
          remote_size?: number | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      inventory_feed_jobs: {
        Row: {
          attempts: number
          created_at: string
          event_id: string | null
          finished_at: string | null
          id: string
          kind: string
          last_error: string | null
          lock_token: string | null
          locked_until: string | null
          max_attempts: number
          next_attempt_at: string
          path: string
          provider: string
          requested_by: string | null
          result: Json | null
          run_id: string | null
          started_at: string | null
          status: string
          trigger: string
          version_key: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          event_id?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          lock_token?: string | null
          locked_until?: string | null
          max_attempts?: number
          next_attempt_at?: string
          path: string
          provider?: string
          requested_by?: string | null
          result?: Json | null
          run_id?: string | null
          started_at?: string | null
          status?: string
          trigger: string
          version_key?: string | null
        }
        Update: {
          attempts?: number
          created_at?: string
          event_id?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          lock_token?: string | null
          locked_until?: string | null
          max_attempts?: number
          next_attempt_at?: string
          path?: string
          provider?: string
          requested_by?: string | null
          result?: Json | null
          run_id?: string | null
          started_at?: string | null
          status?: string
          trigger?: string
          version_key?: string | null
        }
        Relationships: []
      }
      inventory_feed_runs: {
        Row: {
          affected_store_ids: string[]
          binding_id: string | null
          binding_status: string | null
          content_sha256: string | null
          failure_reason: string | null
          file_id: string | null
          finished_at: string | null
          id: string
          job_id: string | null
          kind: string
          path: string
          provider: string
          remote_mtime: string | null
          remote_size: number | null
          report: Json | null
          started_at: string
          status: string
          tenant_id: string | null
          triggered_by: string | null
        }
        ComputedFields: never
        Insert: {
          affected_store_ids?: string[]
          binding_id?: string | null
          binding_status?: string | null
          content_sha256?: string | null
          failure_reason?: string | null
          file_id?: string | null
          finished_at?: string | null
          id?: string
          job_id?: string | null
          kind?: string
          path: string
          provider?: string
          remote_mtime?: string | null
          remote_size?: number | null
          report?: Json | null
          started_at?: string
          status?: string
          tenant_id?: string | null
          triggered_by?: string | null
        }
        Update: {
          affected_store_ids?: string[]
          binding_id?: string | null
          binding_status?: string | null
          content_sha256?: string | null
          failure_reason?: string | null
          file_id?: string | null
          finished_at?: string | null
          id?: string
          job_id?: string | null
          kind?: string
          path?: string
          provider?: string
          remote_mtime?: string | null
          remote_size?: number | null
          report?: Json | null
          started_at?: string
          status?: string
          tenant_id?: string | null
          triggered_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_feed_runs_binding_id_fkey"
            columns: ["binding_id"]
            isOneToOne: false
            referencedRelation: "inventory_feed_bindings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_feed_runs_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "inventory_feed_files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_feed_runs_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "inventory_feed_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_feed_versions: {
        Row: {
          claimed_until: string | null
          content_sha256: string | null
          created_at: string
          finished_at: string | null
          id: string
          job_id: string | null
          path: string
          provider: string
          remote_checksum: string | null
          remote_mtime: string | null
          remote_size: number | null
          run_id: string | null
          status: string
          version_key: string
        }
        ComputedFields: never
        Insert: {
          claimed_until?: string | null
          content_sha256?: string | null
          created_at?: string
          finished_at?: string | null
          id?: string
          job_id?: string | null
          path: string
          provider?: string
          remote_checksum?: string | null
          remote_mtime?: string | null
          remote_size?: number | null
          run_id?: string | null
          status?: string
          version_key: string
        }
        Update: {
          claimed_until?: string | null
          content_sha256?: string | null
          created_at?: string
          finished_at?: string | null
          id?: string
          job_id?: string | null
          path?: string
          provider?: string
          remote_checksum?: string | null
          remote_mtime?: string | null
          remote_size?: number | null
          run_id?: string | null
          status?: string
          version_key?: string
        }
        Relationships: []
      }
      inventory_group_view_grants: {
        Row: {
          granted_at: string
          granted_by: string | null
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          granted_by?: string | null
          tenant_id: string
          user_id: string
        }
        Update: {
          granted_at?: string
          granted_by?: string | null
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_group_view_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_group_view_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_network_audit: {
        Row: {
          action: string
          actor: string | null
          after: Json | null
          at: string
          before: Json | null
          entity: string
          entity_id: string | null
          group_id: string | null
          id: number
          store_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          after?: Json | null
          at?: string
          before?: Json | null
          entity: string
          entity_id?: string | null
          group_id?: string | null
          id?: number
          store_id?: string | null
        }
        Update: {
          action?: string
          actor?: string | null
          after?: Json | null
          at?: string
          before?: Json | null
          entity?: string
          entity_id?: string | null
          group_id?: string | null
          id?: number
          store_id?: string | null
        }
        Relationships: []
      }
      inventory_sharing_rules: {
        Row: {
          connect_card: boolean
          created_at: string
          created_by: string | null
          customer_room: boolean
          destination_store_id: string
          effective_from: string
          effective_until: string | null
          group_id: string
          id: string
          include_certified: boolean
          include_new: boolean
          include_used: boolean
          note: string | null
          priority: number
          revoked_at: string | null
          revoked_by: string | null
          show_details: boolean
          show_prices: boolean
          source_store_id: string
          status: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          connect_card?: boolean
          created_at?: string
          created_by?: string | null
          customer_room?: boolean
          destination_store_id: string
          effective_from?: string
          effective_until?: string | null
          group_id: string
          id?: string
          include_certified?: boolean
          include_new?: boolean
          include_used?: boolean
          note?: string | null
          priority?: number
          revoked_at?: string | null
          revoked_by?: string | null
          show_details?: boolean
          show_prices?: boolean
          source_store_id: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          connect_card?: boolean
          created_at?: string
          created_by?: string | null
          customer_room?: boolean
          destination_store_id?: string
          effective_from?: string
          effective_until?: string | null
          group_id?: string
          id?: string
          include_certified?: boolean
          include_new?: boolean
          include_used?: boolean
          note?: string | null
          priority?: number
          revoked_at?: string | null
          revoked_by?: string | null
          show_details?: boolean
          show_prices?: boolean
          source_store_id?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_sharing_rules_destination_store_id_fkey"
            columns: ["destination_store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_sharing_rules_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "dealer_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_sharing_rules_source_store_id_fkey"
            columns: ["source_store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_snapshot_vehicles: {
        Row: {
          body: string | null
          certified: boolean
          condition: string
          description: string | null
          drivetrain: string | null
          engine: string | null
          equipment: NonNullable<Json>
          exterior_color: string | null
          feed_price: number | null
          feed_price_status: string
          fuel: string | null
          interior_color: string | null
          inventory_date: string | null
          make: string | null
          mileage: number | null
          model: string | null
          msrp: number | null
          photos: NonNullable<Json>
          photos_modified_at: string | null
          row_number: number
          series_detail: string | null
          snapshot_id: string
          stock_number: string | null
          transmission: string | null
          trim: string | null
          vin: string
          year: number | null
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          certified?: boolean
          condition: string
          description?: string | null
          drivetrain?: string | null
          engine?: string | null
          equipment?: NonNullable<Json>
          exterior_color?: string | null
          feed_price?: number | null
          feed_price_status: string
          fuel?: string | null
          interior_color?: string | null
          inventory_date?: string | null
          make?: string | null
          mileage?: number | null
          model?: string | null
          msrp?: number | null
          photos?: NonNullable<Json>
          photos_modified_at?: string | null
          row_number: number
          series_detail?: string | null
          snapshot_id: string
          stock_number?: string | null
          transmission?: string | null
          trim?: string | null
          vin: string
          year?: number | null
        }
        Update: {
          body?: string | null
          certified?: boolean
          condition?: string
          description?: string | null
          drivetrain?: string | null
          engine?: string | null
          equipment?: NonNullable<Json>
          exterior_color?: string | null
          feed_price?: number | null
          feed_price_status?: string
          fuel?: string | null
          interior_color?: string | null
          inventory_date?: string | null
          make?: string | null
          mileage?: number | null
          model?: string | null
          msrp?: number | null
          photos?: NonNullable<Json>
          photos_modified_at?: string | null
          row_number?: number
          series_detail?: string | null
          snapshot_id?: string
          stock_number?: string | null
          transmission?: string | null
          trim?: string | null
          vin?: string
          year?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_snapshot_vehicles_snapshot_id_fkey"
            columns: ["snapshot_id"]
            isOneToOne: false
            referencedRelation: "inventory_store_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_source_mappings: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          created_at: string
          evidence: Json | null
          group_id: string
          id: string
          identity_acknowledged: boolean
          note: string | null
          observed_identity: NonNullable<Json>
          proposed_at: string
          proposed_by: string | null
          provider: string
          revoked_at: string | null
          revoked_by: string | null
          source_dealer_id: string
          status: string
          store_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          evidence?: Json | null
          group_id: string
          id?: string
          identity_acknowledged?: boolean
          note?: string | null
          observed_identity: NonNullable<Json>
          proposed_at?: string
          proposed_by?: string | null
          provider?: string
          revoked_at?: string | null
          revoked_by?: string | null
          source_dealer_id: string
          status?: string
          store_id: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          evidence?: Json | null
          group_id?: string
          id?: string
          identity_acknowledged?: boolean
          note?: string | null
          observed_identity?: NonNullable<Json>
          proposed_at?: string
          proposed_by?: string | null
          provider?: string
          revoked_at?: string | null
          revoked_by?: string | null
          source_dealer_id?: string
          status?: string
          store_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_source_mappings_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "dealer_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_source_mappings_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_store_snapshots: {
        Row: {
          applied_at: string | null
          clean: boolean
          content_sha256: string
          created_at: string
          duplicate_count: number
          group_id: string | null
          id: string
          invalid_count: number
          job_id: string | null
          mapping_id: string | null
          path: string
          photo_missing_count: number
          price_missing_count: number
          reason: string | null
          report: Json | null
          row_count: number
          run_id: string | null
          source_dealer_id: string
          source_mtime: string
          status: string
          store_id: string | null
          valid_count: number
        }
        ComputedFields: never
        Insert: {
          applied_at?: string | null
          clean?: boolean
          content_sha256: string
          created_at?: string
          duplicate_count?: number
          group_id?: string | null
          id?: string
          invalid_count?: number
          job_id?: string | null
          mapping_id?: string | null
          path: string
          photo_missing_count?: number
          price_missing_count?: number
          reason?: string | null
          report?: Json | null
          row_count?: number
          run_id?: string | null
          source_dealer_id: string
          source_mtime: string
          status?: string
          store_id?: string | null
          valid_count?: number
        }
        Update: {
          applied_at?: string | null
          clean?: boolean
          content_sha256?: string
          created_at?: string
          duplicate_count?: number
          group_id?: string | null
          id?: string
          invalid_count?: number
          job_id?: string | null
          mapping_id?: string | null
          path?: string
          photo_missing_count?: number
          price_missing_count?: number
          reason?: string | null
          report?: Json | null
          row_count?: number
          run_id?: string | null
          source_dealer_id?: string
          source_mtime?: string
          status?: string
          store_id?: string | null
          valid_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "inventory_store_snapshots_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "dealer_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_store_snapshots_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "inventory_feed_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_store_snapshots_mapping_id_fkey"
            columns: ["mapping_id"]
            isOneToOne: false
            referencedRelation: "inventory_source_mappings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_store_snapshots_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "inventory_feed_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_store_snapshots_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_store_state: {
        Row: {
          last_applied_at: string | null
          last_applied_sha256: string | null
          last_applied_snapshot_id: string | null
          last_applied_source_mtime: string | null
          last_failure_at: string | null
          last_failure_reason: string | null
          last_run_id: string | null
          last_trusted_at: string | null
          last_trusted_snapshot_id: string | null
          last_trusted_valid_count: number | null
          store_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          last_applied_at?: string | null
          last_applied_sha256?: string | null
          last_applied_snapshot_id?: string | null
          last_applied_source_mtime?: string | null
          last_failure_at?: string | null
          last_failure_reason?: string | null
          last_run_id?: string | null
          last_trusted_at?: string | null
          last_trusted_snapshot_id?: string | null
          last_trusted_valid_count?: number | null
          store_id: string
          updated_at?: string
        }
        Update: {
          last_applied_at?: string | null
          last_applied_sha256?: string | null
          last_applied_snapshot_id?: string | null
          last_applied_source_mtime?: string | null
          last_failure_at?: string | null
          last_failure_reason?: string | null
          last_run_id?: string | null
          last_trusted_at?: string | null
          last_trusted_snapshot_id?: string | null
          last_trusted_valid_count?: number | null
          store_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_store_state_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: true
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_sync_errors: {
        Row: {
          code: string | null
          created_at: string
          id: string
          message: string | null
          sync_run_id: string
          tenant_id: string
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          code?: string | null
          created_at?: string
          id?: string
          message?: string | null
          sync_run_id: string
          tenant_id: string
          vin?: string | null
        }
        Update: {
          code?: string | null
          created_at?: string
          id?: string
          message?: string | null
          sync_run_id?: string
          tenant_id?: string
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_sync_errors_sync_run_id_fkey"
            columns: ["sync_run_id"]
            isOneToOne: false
            referencedRelation: "inventory_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_sync_runs: {
        Row: {
          created_at: string
          error_summary: string | null
          finished_at: string | null
          http_status: number | null
          id: string
          matched_dealer: string | null
          new_vehicles: number
          num_found: number
          prices_recorded: number
          raw: Json | null
          removed: number
          seen: number
          source: string
          started_at: string
          status: string
          tenant_id: string
          updated_vehicles: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_summary?: string | null
          finished_at?: string | null
          http_status?: number | null
          id?: string
          matched_dealer?: string | null
          new_vehicles?: number
          num_found?: number
          prices_recorded?: number
          raw?: Json | null
          removed?: number
          seen?: number
          source?: string
          started_at?: string
          status: string
          tenant_id: string
          updated_vehicles?: number
        }
        Update: {
          created_at?: string
          error_summary?: string | null
          finished_at?: string | null
          http_status?: number | null
          id?: string
          matched_dealer?: string | null
          new_vehicles?: number
          num_found?: number
          prices_recorded?: number
          raw?: Json | null
          removed?: number
          seen?: number
          source?: string
          started_at?: string
          status?: string
          tenant_id?: string
          updated_vehicles?: number
        }
        Relationships: []
      }
      inventory_vin_conflicts: {
        Row: {
          claiming_store_id: string
          existing_inventory_id: string | null
          existing_listing_id: string | null
          existing_store_id: string | null
          first_seen_at: string
          group_id: string
          id: string
          kind: string
          last_seen_at: string
          note: string | null
          resolved_at: string | null
          resolved_by: string | null
          snapshot_id: string | null
          status: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          claiming_store_id: string
          existing_inventory_id?: string | null
          existing_listing_id?: string | null
          existing_store_id?: string | null
          first_seen_at?: string
          group_id: string
          id?: string
          kind: string
          last_seen_at?: string
          note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          snapshot_id?: string | null
          status?: string
          vin: string
        }
        Update: {
          claiming_store_id?: string
          existing_inventory_id?: string | null
          existing_listing_id?: string | null
          existing_store_id?: string | null
          first_seen_at?: string
          group_id?: string
          id?: string
          kind?: string
          last_seen_at?: string
          note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          snapshot_id?: string | null
          status?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_vin_conflicts_claiming_store_id_fkey"
            columns: ["claiming_store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_vin_conflicts_existing_inventory_id_fkey"
            columns: ["existing_inventory_id"]
            isOneToOne: false
            referencedRelation: "store_inventory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_vin_conflicts_existing_listing_id_fkey"
            columns: ["existing_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_vin_conflicts_existing_store_id_fkey"
            columns: ["existing_store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_vin_conflicts_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "dealer_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          captured_at: string
          created_at: string
          email: string
          escalated_at: string | null
          escalation_level: number
          first_response_at: string | null
          id: string
          name: string
          notes: string
          phone: string
          routed_agent_id: string | null
          routing: Json | null
          signing_url: string
          source: string
          status: string
          store_id: string | null
          sub_source: string | null
          tenant_id: string | null
          updated_at: string
          vehicle_interest: string
          vehicle_vin: string
        }
        ComputedFields: never
        Insert: {
          captured_at?: string
          created_at?: string
          email?: string
          escalated_at?: string | null
          escalation_level?: number
          first_response_at?: string | null
          id?: string
          name?: string
          notes?: string
          phone?: string
          routed_agent_id?: string | null
          routing?: Json | null
          signing_url?: string
          source?: string
          status?: string
          store_id?: string | null
          sub_source?: string | null
          tenant_id?: string | null
          updated_at?: string
          vehicle_interest?: string
          vehicle_vin?: string
        }
        Update: {
          captured_at?: string
          created_at?: string
          email?: string
          escalated_at?: string | null
          escalation_level?: number
          first_response_at?: string | null
          id?: string
          name?: string
          notes?: string
          phone?: string
          routed_agent_id?: string | null
          routing?: Json | null
          signing_url?: string
          source?: string
          status?: string
          store_id?: string | null
          sub_source?: string | null
          tenant_id?: string | null
          updated_at?: string
          vehicle_interest?: string
          vehicle_vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      lot_label_replacement_tasks: {
        Row: {
          id: string
          opened_at: string
          opened_by: string | null
          owner_role: string
          print_confirmed_at: string | null
          print_confirmed_by: string | null
          print_document_id: string | null
          reason: string
          replaced_at: string | null
          replaced_by: string | null
          target_fingerprint: string
          target_version: number
          tenant_id: string
          updated_at: string
          vehicle_id: string
          vehicle_instance_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          opened_at?: string
          opened_by?: string | null
          owner_role?: string
          print_confirmed_at?: string | null
          print_confirmed_by?: string | null
          print_document_id?: string | null
          reason: string
          replaced_at?: string | null
          replaced_by?: string | null
          target_fingerprint: string
          target_version: number
          tenant_id: string
          updated_at?: string
          vehicle_id: string
          vehicle_instance_id: string
        }
        Update: {
          id?: string
          opened_at?: string
          opened_by?: string | null
          owner_role?: string
          print_confirmed_at?: string | null
          print_confirmed_by?: string | null
          print_document_id?: string | null
          reason?: string
          replaced_at?: string | null
          replaced_by?: string | null
          target_fingerprint?: string
          target_version?: number
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string
          vehicle_instance_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lot_label_replacement_tasks_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_label_replacement_tasks_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_label_replacement_tasks_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_label_replacement_tasks_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      market_cohort_snapshots: {
        Row: {
          algorithm_version: string
          certified_share: number | null
          cohort_body_type: string | null
          cohort_certified_class: string | null
          cohort_drivetrain: string | null
          cohort_hash: string
          cohort_make: string | null
          cohort_model: string | null
          cohort_powertrain: string | null
          cohort_radius_miles: number | null
          cohort_rules_version: string
          cohort_trim: string | null
          cohort_vehicle_class: string | null
          cohort_year: number | null
          cohort_zip: string | null
          created_at: string
          eligible_observation_count: number
          evidence_sufficiency: string
          id: string
          independent_rooftop_count: number
          observation_p25: number | null
          observation_p50: number | null
          observation_p75: number | null
          observations: NonNullable<Json>
          observed_at: string
          own_rooftop_excluded_count: number
          query_dimensions: NonNullable<Json>
          snapshot_fingerprint: string
          snapshot_rules_version: string
          source_endpoint_category: string
          source_function: string
          superseded_by: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          algorithm_version: string
          certified_share?: number | null
          cohort_body_type?: string | null
          cohort_certified_class?: string | null
          cohort_drivetrain?: string | null
          cohort_hash: string
          cohort_make?: string | null
          cohort_model?: string | null
          cohort_powertrain?: string | null
          cohort_radius_miles?: number | null
          cohort_rules_version: string
          cohort_trim?: string | null
          cohort_vehicle_class?: string | null
          cohort_year?: number | null
          cohort_zip?: string | null
          created_at?: string
          eligible_observation_count?: number
          evidence_sufficiency: string
          id?: string
          independent_rooftop_count?: number
          observation_p25?: number | null
          observation_p50?: number | null
          observation_p75?: number | null
          observations?: NonNullable<Json>
          observed_at?: string
          own_rooftop_excluded_count?: number
          query_dimensions?: NonNullable<Json>
          snapshot_fingerprint: string
          snapshot_rules_version: string
          source_endpoint_category: string
          source_function: string
          superseded_by?: string | null
          tenant_id: string
        }
        Update: {
          algorithm_version?: string
          certified_share?: number | null
          cohort_body_type?: string | null
          cohort_certified_class?: string | null
          cohort_drivetrain?: string | null
          cohort_hash?: string
          cohort_make?: string | null
          cohort_model?: string | null
          cohort_powertrain?: string | null
          cohort_radius_miles?: number | null
          cohort_rules_version?: string
          cohort_trim?: string | null
          cohort_vehicle_class?: string | null
          cohort_year?: number | null
          cohort_zip?: string | null
          created_at?: string
          eligible_observation_count?: number
          evidence_sufficiency?: string
          id?: string
          independent_rooftop_count?: number
          observation_p25?: number | null
          observation_p50?: number | null
          observation_p75?: number | null
          observations?: NonNullable<Json>
          observed_at?: string
          own_rooftop_excluded_count?: number
          query_dimensions?: NonNullable<Json>
          snapshot_fingerprint?: string
          snapshot_rules_version?: string
          source_endpoint_category?: string
          source_function?: string
          superseded_by?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "market_cohort_snapshots_superseded_by_fkey"
            columns: ["superseded_by"]
            isOneToOne: false
            referencedRelation: "market_cohort_snapshots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_cohort_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_cohort_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      market_pricing_legacy_payloads: {
        Row: {
          id: string
          listing_id: string
          moved_at: string
          moved_from: string
          payload: NonNullable<Json>
          source_writer: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          listing_id: string
          moved_at?: string
          moved_from?: string
          payload: NonNullable<Json>
          source_writer?: string
          tenant_id: string
          vin: string
        }
        Update: {
          id?: string
          listing_id?: string
          moved_at?: string
          moved_from?: string
          payload?: NonNullable<Json>
          source_writer?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: []
      }
      market_provider_budgets: {
        Row: {
          created_at: string
          enabled: boolean
          monthly_budget_usd: number
          per_call_cost_usd: number
          provider: string
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          monthly_budget_usd?: number
          per_call_cost_usd?: number
          provider?: string
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          enabled?: boolean
          monthly_budget_usd?: number
          per_call_cost_usd?: number
          provider?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "market_provider_budgets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_provider_budgets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      market_value_model_metrics: {
        Row: {
          bias: number | null
          cohort: NonNullable<Json>
          created_at: string
          evaluated_from: string
          evaluated_to: string
          false_positive_rate: number | null
          id: string
          interval_coverage: number | null
          mae: number | null
          mape: number | null
          median_absolute_error: number | null
          model_key: string
          model_version: string
          notes: string | null
          sample_size: number
          stability: number | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          bias?: number | null
          cohort?: NonNullable<Json>
          created_at?: string
          evaluated_from: string
          evaluated_to: string
          false_positive_rate?: number | null
          id?: string
          interval_coverage?: number | null
          mae?: number | null
          mape?: number | null
          median_absolute_error?: number | null
          model_key: string
          model_version: string
          notes?: string | null
          sample_size?: number
          stability?: number | null
          tenant_id?: string | null
        }
        Update: {
          bias?: number | null
          cohort?: NonNullable<Json>
          created_at?: string
          evaluated_from?: string
          evaluated_to?: string
          false_positive_rate?: number | null
          id?: string
          interval_coverage?: number | null
          mae?: number | null
          mape?: number | null
          median_absolute_error?: number | null
          model_key?: string
          model_version?: string
          notes?: string | null
          sample_size?: number
          stability?: number | null
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "market_value_model_metrics_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_value_model_metrics_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      marketcheck_launch_checks: {
        Row: {
          check_key: string
          detail: NonNullable<Json>
          evidence_ref: string | null
          status: string
          summary: string
          verified_at: string
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          check_key: string
          detail?: NonNullable<Json>
          evidence_ref?: string | null
          status: string
          summary: string
          verified_at?: string
          verified_by?: string | null
        }
        Update: {
          check_key?: string
          detail?: NonNullable<Json>
          evidence_ref?: string | null
          status?: string
          summary?: string
          verified_at?: string
          verified_by?: string | null
        }
        Relationships: []
      }
      marketcheck_launch_control: {
        Row: {
          activated_at: string | null
          activated_by: string | null
          active_store_ids: string[]
          baseline_non_syndication: boolean
          canary_started_at: string | null
          emergency_stop: boolean
          id: number
          last_expanded_at: string | null
          paused_at: string | null
          paused_reason: string | null
          pilot_started_at: string | null
          plan_version: number | null
          previous_budget: Json | null
          previous_cron: Json | null
          previous_policies: Json | null
          state: string
          stop_reason: string | null
          stopped_at: string | null
          stopped_by: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          activated_by?: string | null
          active_store_ids?: string[]
          baseline_non_syndication?: boolean
          canary_started_at?: string | null
          emergency_stop?: boolean
          id?: number
          last_expanded_at?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          pilot_started_at?: string | null
          plan_version?: number | null
          previous_budget?: Json | null
          previous_cron?: Json | null
          previous_policies?: Json | null
          state?: string
          stop_reason?: string | null
          stopped_at?: string | null
          stopped_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          activated_at?: string | null
          activated_by?: string | null
          active_store_ids?: string[]
          baseline_non_syndication?: boolean
          canary_started_at?: string | null
          emergency_stop?: boolean
          id?: number
          last_expanded_at?: string | null
          paused_at?: string | null
          paused_reason?: string | null
          pilot_started_at?: string | null
          plan_version?: number | null
          previous_budget?: Json | null
          previous_cron?: Json | null
          previous_policies?: Json | null
          state?: string
          stop_reason?: string | null
          stopped_at?: string | null
          stopped_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketcheck_launch_control_plan_version_fkey"
            columns: ["plan_version"]
            isOneToOne: false
            referencedRelation: "marketcheck_launch_plans"
            referencedColumns: ["version"]
          },
        ]
      }
      marketcheck_launch_events: {
        Row: {
          action: string
          actor: string | null
          actor_kind: string
          at: string
          detail: NonNullable<Json>
          from_state: string | null
          id: number
          plan_version: number | null
          result: string
          to_state: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          actor_kind?: string
          at?: string
          detail?: NonNullable<Json>
          from_state?: string | null
          id?: number
          plan_version?: number | null
          result: string
          to_state?: string | null
        }
        Update: {
          action?: string
          actor?: string | null
          actor_kind?: string
          at?: string
          detail?: NonNullable<Json>
          from_state?: string | null
          id?: number
          plan_version?: number | null
          result?: string
          to_state?: string | null
        }
        Relationships: []
      }
      marketcheck_launch_plans: {
        Row: {
          account_usd_cap: number | null
          allow_staff_ai: boolean
          allowed_callers: string[]
          approved_at: string | null
          approved_by: string | null
          canary_max_calls: number
          canary_store_id: string
          canary_store_usd_cap: number | null
          canary_window_hours: number
          created_at: string
          created_by: string | null
          cron_jobs: NonNullable<Json>
          daily_call_ceiling: number
          error_tripwire_per_hour: number
          feed_max_age_hours: number
          hourly_call_ceiling: number
          notes: string | null
          products: string[]
          required_gate_version: string
          rollout: NonNullable<Json>
          status: string
          title: string
          uncertain_tripwire_per_hour: number
          version: number
          workload: Json | null
        }
        ComputedFields: never
        Insert: {
          account_usd_cap?: number | null
          allow_staff_ai?: boolean
          allowed_callers: string[]
          approved_at?: string | null
          approved_by?: string | null
          canary_max_calls: number
          canary_store_id: string
          canary_store_usd_cap?: number | null
          canary_window_hours?: number
          created_at?: string
          created_by?: string | null
          cron_jobs?: NonNullable<Json>
          daily_call_ceiling: number
          error_tripwire_per_hour?: number
          feed_max_age_hours?: number
          hourly_call_ceiling: number
          notes?: string | null
          products: string[]
          required_gate_version: string
          rollout?: NonNullable<Json>
          status?: string
          title: string
          uncertain_tripwire_per_hour?: number
          version: number
          workload?: Json | null
        }
        Update: {
          account_usd_cap?: number | null
          allow_staff_ai?: boolean
          allowed_callers?: string[]
          approved_at?: string | null
          approved_by?: string | null
          canary_max_calls?: number
          canary_store_id?: string
          canary_store_usd_cap?: number | null
          canary_window_hours?: number
          created_at?: string
          created_by?: string | null
          cron_jobs?: NonNullable<Json>
          daily_call_ceiling?: number
          error_tripwire_per_hour?: number
          feed_max_age_hours?: number
          hourly_call_ceiling?: number
          notes?: string | null
          products?: string[]
          required_gate_version?: string
          rollout?: NonNullable<Json>
          status?: string
          title?: string
          uncertain_tripwire_per_hour?: number
          version?: number
          workload?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "marketcheck_launch_plans_canary_store_id_fkey"
            columns: ["canary_store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      marketcheck_launch_work: {
        Row: {
          admissions: number
          attempts: number
          dispatched_at: string | null
          enqueued_at: string
          finished_at: string | null
          id: number
          plan_version: number
          priority: number
          product: string
          request_id: number | null
          result: Json | null
          status: string
          store_id: string
          tenant_id: string
          vehicle_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          admissions?: number
          attempts?: number
          dispatched_at?: string | null
          enqueued_at?: string
          finished_at?: string | null
          id?: number
          plan_version: number
          priority?: number
          product: string
          request_id?: number | null
          result?: Json | null
          status?: string
          store_id: string
          tenant_id: string
          vehicle_id?: string | null
          vin: string
        }
        Update: {
          admissions?: number
          attempts?: number
          dispatched_at?: string | null
          enqueued_at?: string
          finished_at?: string | null
          id?: number
          plan_version?: number
          priority?: number
          product?: string
          request_id?: number | null
          result?: Json | null
          status?: string
          store_id?: string
          tenant_id?: string
          vehicle_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketcheck_launch_work_plan_version_fkey"
            columns: ["plan_version"]
            isOneToOne: false
            referencedRelation: "marketcheck_launch_plans"
            referencedColumns: ["version"]
          },
        ]
      }
      marketcheck_sync_config: {
        Row: {
          allowed: boolean
          created_at: string
          day_of_week: number
          dealer_id: string
          enabled: boolean
          frequency: string
          last_good_at: string | null
          last_good_count: number
          last_run_at: string | null
          last_status: NonNullable<Json>
          max_vehicles: number
          mc_scope_param: string
          mc_scope_value: string
          rooftop_name: string
          rooftop_street: string
          rooftop_verified_at: string | null
          rooftop_zip: string
          run_hour: number
          source: string
          strict_rooftop: boolean
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          allowed?: boolean
          created_at?: string
          day_of_week?: number
          dealer_id?: string
          enabled?: boolean
          frequency?: string
          last_good_at?: string | null
          last_good_count?: number
          last_run_at?: string | null
          last_status?: NonNullable<Json>
          max_vehicles?: number
          mc_scope_param?: string
          mc_scope_value?: string
          rooftop_name?: string
          rooftop_street?: string
          rooftop_verified_at?: string | null
          rooftop_zip?: string
          run_hour?: number
          source?: string
          strict_rooftop?: boolean
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          allowed?: boolean
          created_at?: string
          day_of_week?: number
          dealer_id?: string
          enabled?: boolean
          frequency?: string
          last_good_at?: string | null
          last_good_count?: number
          last_run_at?: string | null
          last_status?: NonNullable<Json>
          max_vehicles?: number
          mc_scope_param?: string
          mc_scope_value?: string
          rooftop_name?: string
          rooftop_street?: string
          rooftop_verified_at?: string | null
          rooftop_zip?: string
          run_hour?: number
          source?: string
          strict_rooftop?: boolean
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketcheck_sync_config_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketcheck_sync_config_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      marketcheck_vehicle_cache: {
        Row: {
          created_at: string
          id: string
          incentives_customer_zip: NonNullable<Json>
          incentives_customer_zip_code: string | null
          incentives_customer_zip_pulled_at: string | null
          incentives_dealer_zip: NonNullable<Json>
          tenant_id: string
          updated_at: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          incentives_customer_zip?: NonNullable<Json>
          incentives_customer_zip_code?: string | null
          incentives_customer_zip_pulled_at?: string | null
          incentives_dealer_zip?: NonNullable<Json>
          tenant_id: string
          updated_at?: string
          vin: string
        }
        Update: {
          created_at?: string
          id?: string
          incentives_customer_zip?: NonNullable<Json>
          incentives_customer_zip_code?: string | null
          incentives_customer_zip_pulled_at?: string | null
          incentives_dealer_zip?: NonNullable<Json>
          tenant_id?: string
          updated_at?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketcheck_vehicle_cache_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketcheck_vehicle_cache_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      marketpass_branding_settings: {
        Row: {
          id: string
          revision: number
          store_id: string | null
          tenant_id: string | null
          updated_at: string
          updated_by: string | null
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          revision?: number
          store_id?: string | null
          tenant_id?: string | null
          updated_at?: string
          updated_by?: string | null
          variant_id?: string | null
        }
        Update: {
          id?: string
          revision?: number
          store_id?: string | null
          tenant_id?: string | null
          updated_at?: string
          updated_by?: string | null
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketpass_branding_settings_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketpass_branding_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketpass_branding_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_appearance_evidence: {
        Row: {
          appearance_kind: string
          appearance_sha: string
          evidence_ref: string
          full_configuration_sha: string
          id: string
          profile_revision: string
          reviewed_at: string
          reviewer_ref: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          upholstery_visibility: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          appearance_kind: string
          appearance_sha: string
          evidence_ref: string
          full_configuration_sha: string
          id?: string
          profile_revision: string
          reviewed_at?: string
          reviewer_ref: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          upholstery_visibility: string
          vin: string
        }
        Update: {
          appearance_kind?: string
          appearance_sha?: string
          evidence_ref?: string
          full_configuration_sha?: string
          id?: string
          profile_revision?: string
          reviewed_at?: string
          reviewer_ref?: string
          source_revision?: string
          stay_id?: string
          store_id?: string
          tenant_id?: string
          upholstery_visibility?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_appearance_evidence_stay_id_tenant_id_store_id_vin_fkey"
            columns: ["stay_id", "tenant_id", "store_id", "vin"]
            isOneToOne: false
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id", "tenant_id", "store_id", "vin"]
          },
          {
            foreignKeyName: "mp_appearance_evidence_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_appearance_evidence_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_approved_compositions: {
        Row: {
          anchor: string | null
          building_angle: string
          camera_profile: string
          code: string
          contract_revision: string
          enabled: boolean
          family: string
          label: string
          requirements: string[]
          revision: number
          scene: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          anchor?: string | null
          building_angle: string
          camera_profile: string
          code: string
          contract_revision: string
          enabled?: boolean
          family: string
          label: string
          requirements?: string[]
          revision?: number
          scene?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          anchor?: string | null
          building_angle?: string
          camera_profile?: string
          code?: string
          contract_revision?: string
          enabled?: boolean
          family?: string
          label?: string
          requirements?: string[]
          revision?: number
          scene?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mp_approved_compositions_camera_profile_family_fkey"
            columns: ["camera_profile", "family"]
            isOneToOne: false
            referencedRelation: "mp_composition_camera_profiles"
            referencedColumns: ["id", "family"]
          },
          {
            foreignKeyName: "mp_approved_compositions_family_fkey"
            columns: ["family"]
            isOneToOne: false
            referencedRelation: "mp_image_families"
            referencedColumns: ["family"]
          },
        ]
      }
      mp_artwork_exchange_nonces: {
        Row: {
          claimed_at: string | null
          expires_at: string
          issuer: string
          nonce: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string | null
          expires_at: string
          issuer: string
          nonce: string
        }
        Update: {
          claimed_at?: string | null
          expires_at?: string
          issuer?: string
          nonce?: string
        }
        Relationships: []
      }
      mp_artwork_governance_events: {
        Row: {
          action: string
          actor_id: string
          asset_id: string
          asset_kind: string
          created_at: string
          decision_revision: number
          digest: string
          policy_revision: string
          reason: string
          related_asset_id: string | null
          seq: number
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          asset_id: string
          asset_kind: string
          created_at?: string
          decision_revision: number
          digest: string
          policy_revision: string
          reason: string
          related_asset_id?: string | null
          seq?: number
          tenant_id: string
        }
        Update: {
          action?: string
          actor_id?: string
          asset_id?: string
          asset_kind?: string
          created_at?: string
          decision_revision?: number
          digest?: string
          policy_revision?: string
          reason?: string
          related_asset_id?: string | null
          seq?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_artwork_governance_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_artwork_governance_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_artwork_placement_grant_audit: {
        Row: {
          actor: string
          app: string
          channel: string
          expires_at: string
          grant_id: string
          new_status: string
          old_status: string | null
          op: string
          reason: string | null
          recorded_at: string
          revision: number
          seq: number
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor?: string
          app: string
          channel: string
          expires_at: string
          grant_id: string
          new_status: string
          old_status?: string | null
          op: string
          reason?: string | null
          recorded_at?: string
          revision: number
          seq?: number
          store_id: string
          tenant_id: string
        }
        Update: {
          actor?: string
          app?: string
          channel?: string
          expires_at?: string
          grant_id?: string
          new_status?: string
          old_status?: string | null
          op?: string
          reason?: string | null
          recorded_at?: string
          revision?: number
          seq?: number
          store_id?: string
          tenant_id?: string
        }
        Relationships: []
      }
      mp_artwork_placement_grants: {
        Row: {
          app: string
          channel: string
          created_at: string
          expires_at: string
          id: string
          reason: string | null
          revision: number
          status: string
          store_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          app: string
          channel: string
          created_at?: string
          expires_at: string
          id?: string
          reason?: string | null
          revision?: number
          status?: string
          store_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          app?: string
          channel?: string
          created_at?: string
          expires_at?: string
          id?: string
          reason?: string | null
          revision?: number
          status?: string
          store_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_artwork_placement_grants_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_artwork_placement_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_artwork_placement_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_autofilm_rooftop_stores: {
        Row: {
          autofilm_rooftop_id: string
          created_at: string
          enabled: boolean
          revision: number
          store_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          autofilm_rooftop_id: string
          created_at?: string
          enabled?: boolean
          revision?: number
          store_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          autofilm_rooftop_id?: string
          created_at?: string
          enabled?: boolean
          revision?: number
          store_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_autofilm_rooftop_stores_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_autofilm_rooftop_stores_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_autofilm_rooftop_stores_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_background_masters: {
        Row: {
          collection_revision: string
          created_at: string
          facility_evidence_ref: string
          family: string
          geometry_id: string
          id: string
          lighting: string
          object_id: string
          object_sha: string
          oem: string
          profile: string
          rights_evidence_ref: string
          season: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          collection_revision: string
          created_at?: string
          facility_evidence_ref: string
          family: string
          geometry_id: string
          id?: string
          lighting: string
          object_id: string
          object_sha: string
          oem: string
          profile: string
          rights_evidence_ref: string
          season: string
          tenant_id: string
        }
        Update: {
          collection_revision?: string
          created_at?: string
          facility_evidence_ref?: string
          family?: string
          geometry_id?: string
          id?: string
          lighting?: string
          object_id?: string
          object_sha?: string
          oem?: string
          profile?: string
          rights_evidence_ref?: string
          season?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_background_masters_object_id_tenant_id_object_sha_fkey"
            columns: ["object_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_media_objects"
            referencedColumns: ["id", "tenant_id", "sha256"]
          },
          {
            foreignKeyName: "mp_background_masters_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_background_masters_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_composition_admin_audit: {
        Row: {
          actor_id: string
          after_state: NonNullable<Json>
          before_state: Json | null
          created_at: string
          reason: string
          revision: number | null
          seq: number
          subject: string
          subject_kind: string
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          after_state: NonNullable<Json>
          before_state?: Json | null
          created_at?: string
          reason: string
          revision?: number | null
          seq?: number
          subject: string
          subject_kind: string
          tenant_id?: string | null
        }
        Update: {
          actor_id?: string
          after_state?: NonNullable<Json>
          before_state?: Json | null
          created_at?: string
          reason?: string
          revision?: number | null
          seq?: number
          subject?: string
          subject_kind?: string
          tenant_id?: string | null
        }
        Relationships: []
      }
      mp_composition_bindings: {
        Row: {
          approval_policy_revision: string | null
          approval_revision: number | null
          bound_at: string
          bound_by: string
          camera_fingerprint: string | null
          camera_profile: string
          camera_revision: number | null
          composition_code: string
          composition_revision: number | null
          contract_revision: string
          device_profile: string
          object_sha: string
          program: string
          rendition_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          approval_policy_revision?: string | null
          approval_revision?: number | null
          bound_at?: string
          bound_by: string
          camera_fingerprint?: string | null
          camera_profile: string
          camera_revision?: number | null
          composition_code: string
          composition_revision?: number | null
          contract_revision: string
          device_profile: string
          object_sha: string
          program: string
          rendition_id: string
          tenant_id: string
        }
        Update: {
          approval_policy_revision?: string | null
          approval_revision?: number | null
          bound_at?: string
          bound_by?: string
          camera_fingerprint?: string | null
          camera_profile?: string
          camera_revision?: number | null
          composition_code?: string
          composition_revision?: number | null
          contract_revision?: string
          device_profile?: string
          object_sha?: string
          program?: string
          rendition_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_composition_bindings_camera_profile_fkey"
            columns: ["camera_profile"]
            isOneToOne: false
            referencedRelation: "mp_composition_camera_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_composition_bindings_composition_code_fkey"
            columns: ["composition_code"]
            isOneToOne: false
            referencedRelation: "mp_approved_compositions"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "mp_composition_bindings_device_profile_fkey"
            columns: ["device_profile"]
            isOneToOne: false
            referencedRelation: "mp_composition_device_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_composition_bindings_rendition_id_tenant_id_object_sha_fkey"
            columns: ["rendition_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_media_renditions"
            referencedColumns: ["id", "tenant_id", "object_sha"]
          },
        ]
      }
      mp_composition_camera_profiles: {
        Row: {
          calibration: string
          camera_height_m: number | null
          family: string
          id: string
          label: string
          lens_mm: number | null
          revision: number
          spec_ref: string | null
          steering_deg: number | null
          updated_at: string
          updated_by: string | null
          vehicle_yaw_deg: number | null
          wheels: string
        }
        ComputedFields: never
        Insert: {
          calibration?: string
          camera_height_m?: number | null
          family: string
          id: string
          label: string
          lens_mm?: number | null
          revision?: number
          spec_ref?: string | null
          steering_deg?: number | null
          updated_at?: string
          updated_by?: string | null
          vehicle_yaw_deg?: number | null
          wheels: string
        }
        Update: {
          calibration?: string
          camera_height_m?: number | null
          family?: string
          id?: string
          label?: string
          lens_mm?: number | null
          revision?: number
          spec_ref?: string | null
          steering_deg?: number | null
          updated_at?: string
          updated_by?: string | null
          vehicle_yaw_deg?: number | null
          wheels?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_composition_camera_profiles_family_fkey"
            columns: ["family"]
            isOneToOne: false
            referencedRelation: "mp_image_families"
            referencedColumns: ["family"]
          },
        ]
      }
      mp_composition_device_profiles: {
        Row: {
          family: string
          height: number
          id: string
          source_revision: string
          width: number
        }
        ComputedFields: never
        Insert: {
          family: string
          height: number
          id: string
          source_revision: string
          width: number
        }
        Update: {
          family?: string
          height?: number
          id?: string
          source_revision?: string
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "mp_composition_device_profiles_family_fkey"
            columns: ["family"]
            isOneToOne: false
            referencedRelation: "mp_image_families"
            referencedColumns: ["family"]
          },
        ]
      }
      mp_dealer_media_preference_audit: {
        Row: {
          actor_id: string
          after_state: NonNullable<Json>
          before_state: NonNullable<Json>
          created_at: string
          reason: string
          revision: number
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          after_state: NonNullable<Json>
          before_state: NonNullable<Json>
          created_at?: string
          reason: string
          revision: number
          store_id: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          after_state?: NonNullable<Json>
          before_state?: NonNullable<Json>
          created_at?: string
          reason?: string
          revision?: number
          store_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_dealer_media_preference_audit_tenant_id_store_id_fkey"
            columns: ["tenant_id", "store_id"]
            isOneToOne: false
            referencedRelation: "mp_dealer_media_preferences"
            referencedColumns: ["tenant_id", "store_id"]
          },
        ]
      }
      mp_dealer_media_preferences: {
        Row: {
          channels: string[]
          cpo_mode: string
          new_mode: string
          platform_revision: number
          revision: number
          rooftop_revision: number
          season_mode: string
          store_id: string
          tenant_id: string
          used_mode: string
        }
        ComputedFields: never
        Insert: {
          channels?: string[]
          cpo_mode?: string
          new_mode?: string
          platform_revision: number
          revision?: number
          rooftop_revision: number
          season_mode?: string
          store_id: string
          tenant_id: string
          used_mode?: string
        }
        Update: {
          channels?: string[]
          cpo_mode?: string
          new_mode?: string
          platform_revision?: number
          revision?: number
          rooftop_revision?: number
          season_mode?: string
          store_id?: string
          tenant_id?: string
          used_mode?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_dealer_media_preferences_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_dealer_media_preferences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_dealer_media_preferences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_dealer_media_preferences_tenant_id_store_id_fkey"
            columns: ["tenant_id", "store_id"]
            isOneToOne: true
            referencedRelation: "mp_media_rooftop_control"
            referencedColumns: ["tenant_id", "store_id"]
          },
        ]
      }
      mp_dealer_studio_history: {
        Row: {
          actor_id: string
          created_at: string
          document: NonNullable<Json>
          platform_revision: number
          reason: string
          revision: number
          rooftop_revision: number
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          created_at?: string
          document: NonNullable<Json>
          platform_revision: number
          reason: string
          revision: number
          rooftop_revision: number
          store_id: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          created_at?: string
          document?: NonNullable<Json>
          platform_revision?: number
          reason?: string
          revision?: number
          rooftop_revision?: number
          store_id?: string
          tenant_id?: string
        }
        Relationships: []
      }
      mp_dealer_studio_settings: {
        Row: {
          channels: string[]
          cinematic: boolean
          manual_season: string | null
          marketpass_composition: string | null
          marketpass_facade: string
          preference_revision: number
          retail_composition: string | null
          retail_facade: string
          retail_inventory: boolean
          season_selection: string
          showroom_ultrawide: boolean
          signage: string
          store_id: string
          tenant_id: string
          vin_overrides: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          channels?: string[]
          cinematic?: boolean
          manual_season?: string | null
          marketpass_composition?: string | null
          marketpass_facade?: string
          preference_revision: number
          retail_composition?: string | null
          retail_facade?: string
          retail_inventory?: boolean
          season_selection?: string
          showroom_ultrawide?: boolean
          signage?: string
          store_id: string
          tenant_id: string
          vin_overrides?: NonNullable<Json>
        }
        Update: {
          channels?: string[]
          cinematic?: boolean
          manual_season?: string | null
          marketpass_composition?: string | null
          marketpass_facade?: string
          preference_revision?: number
          retail_composition?: string | null
          retail_facade?: string
          retail_inventory?: boolean
          season_selection?: string
          showroom_ultrawide?: boolean
          signage?: string
          store_id?: string
          tenant_id?: string
          vin_overrides?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "mp_dealer_studio_settings_marketpass_composition_fkey"
            columns: ["marketpass_composition"]
            isOneToOne: false
            referencedRelation: "mp_approved_compositions"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "mp_dealer_studio_settings_retail_composition_fkey"
            columns: ["retail_composition"]
            isOneToOne: false
            referencedRelation: "mp_approved_compositions"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "mp_dealer_studio_settings_tenant_id_store_id_fkey"
            columns: ["tenant_id", "store_id"]
            isOneToOne: true
            referencedRelation: "mp_dealer_media_preferences"
            referencedColumns: ["tenant_id", "store_id"]
          },
        ]
      }
      mp_historical_artwork_digests: {
        Row: {
          sha256: string
          source: string
        }
        ComputedFields: never
        Insert: {
          sha256: string
          source?: string
        }
        Update: {
          sha256?: string
          source?: string
        }
        Relationships: []
      }
      mp_image_families: {
        Row: {
          catalog_family: string
          family: string
          label: string
        }
        ComputedFields: never
        Insert: {
          catalog_family: string
          family: string
          label: string
        }
        Update: {
          catalog_family?: string
          family?: string
          label?: string
        }
        Relationships: []
      }
      mp_image_family_channels: {
        Row: {
          channel: string
          family: string
          label: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          channel: string
          family: string
          label: string
          sort_order: number
        }
        Update: {
          channel?: string
          family?: string
          label?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "mp_image_family_channels_family_fkey"
            columns: ["family"]
            isOneToOne: false
            referencedRelation: "mp_image_families"
            referencedColumns: ["family"]
          },
        ]
      }
      mp_image_family_masters: {
        Row: {
          bound_at: string
          family: string
          master_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          bound_at?: string
          family: string
          master_id: string
          tenant_id: string
        }
        Update: {
          bound_at?: string
          family?: string
          master_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_image_family_masters_family_fkey"
            columns: ["family"]
            isOneToOne: false
            referencedRelation: "mp_image_families"
            referencedColumns: ["family"]
          },
          {
            foreignKeyName: "mp_image_family_masters_master_id_fkey"
            columns: ["master_id"]
            isOneToOne: true
            referencedRelation: "mp_vehicle_masters"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_inventory_stays: {
        Row: {
          closed_at: string | null
          episode_key: string
          id: string
          instance_id: string
          inventory_id: string
          opened_at: string
          store_id: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          episode_key: string
          id?: string
          instance_id: string
          inventory_id: string
          opened_at?: string
          store_id: string
          tenant_id: string
          vin: string
        }
        Update: {
          closed_at?: string | null
          episode_key?: string
          id?: string
          instance_id?: string
          inventory_id?: string
          opened_at?: string
          store_id?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_inventory_stays_instance_id_fkey"
            columns: ["instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_inventory_stays_inventory_id_fkey"
            columns: ["inventory_id"]
            isOneToOne: false
            referencedRelation: "store_inventory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_inventory_stays_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_inventory_stays_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_inventory_stays_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_media_admin_audit: {
        Row: {
          actor_id: string
          after_state: NonNullable<Json>
          before_state: Json | null
          created_at: string
          reason: string
          revision: number | null
          scope: string
          seq: number
          store_id: string | null
          subject: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          after_state: NonNullable<Json>
          before_state?: Json | null
          created_at?: string
          reason: string
          revision?: number | null
          scope: string
          seq?: number
          store_id?: string | null
          subject?: string | null
          tenant_id?: string | null
        }
        Update: {
          actor_id?: string
          after_state?: NonNullable<Json>
          before_state?: Json | null
          created_at?: string
          reason?: string
          revision?: number | null
          scope?: string
          seq?: number
          store_id?: string | null
          subject?: string | null
          tenant_id?: string | null
        }
        Relationships: []
      }
      mp_media_budget_events: {
        Row: {
          created_at: string
          event_key: string
          event_kind: string
          id: string
          job_id: string
          period_start: string
          receipt_ref: string | null
          reserved_delta: number
          settled_delta: number
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_key: string
          event_kind: string
          id?: string
          job_id: string
          period_start: string
          receipt_ref?: string | null
          reserved_delta: number
          settled_delta: number
          store_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          event_key?: string
          event_kind?: string
          id?: string
          job_id?: string
          period_start?: string
          receipt_ref?: string | null
          reserved_delta?: number
          settled_delta?: number
          store_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_budget_events_job_id_tenant_id_store_id_period_st_fkey"
            columns: ["job_id", "tenant_id", "store_id", "period_start"]
            isOneToOne: false
            referencedRelation: "mp_media_jobs"
            referencedColumns: ["id", "tenant_id", "store_id", "period_start"]
          },
        ]
      }
      mp_media_budgets: {
        Row: {
          cap_cents: number
          enabled: boolean
          frozen: boolean
          period_start: string
          reserved_cents: number
          settled_cents: number
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          cap_cents?: number
          enabled?: boolean
          frozen?: boolean
          period_start: string
          reserved_cents?: number
          settled_cents?: number
          store_id: string
          tenant_id: string
        }
        Update: {
          cap_cents?: number
          enabled?: boolean
          frozen?: boolean
          period_start?: string
          reserved_cents?: number
          settled_cents?: number
          store_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_budgets_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_budgets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_budgets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_media_control_audit: {
        Row: {
          actor_id: string
          after_state: NonNullable<Json>
          before_state: NonNullable<Json>
          created_at: string
          id: string
          reason: string
          revision: number
          scope: string
          store_id: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          after_state: NonNullable<Json>
          before_state: NonNullable<Json>
          created_at?: string
          id?: string
          reason: string
          revision: number
          scope: string
          store_id?: string | null
          tenant_id?: string | null
        }
        Update: {
          actor_id?: string
          after_state?: NonNullable<Json>
          before_state?: NonNullable<Json>
          created_at?: string
          id?: string
          reason?: string
          revision?: number
          scope?: string
          store_id?: string | null
          tenant_id?: string | null
        }
        Relationships: []
      }
      mp_media_delivery_heads: {
        Row: {
          channel: string
          profile: string
          revision: number
          stay_id: string
          store_id: string
          tenant_id: string
          version_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          profile: string
          revision: number
          stay_id: string
          store_id: string
          tenant_id: string
          version_id: string
          vin: string
        }
        Update: {
          channel?: string
          profile?: string
          revision?: number
          stay_id?: string
          store_id?: string
          tenant_id?: string
          version_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_delivery_heads_version_id_tenant_id_store_id_stay_fkey"
            columns: [
              "version_id",
              "tenant_id",
              "store_id",
              "stay_id",
              "vin",
              "channel",
              "profile",
              "revision",
            ]
            isOneToOne: false
            referencedRelation: "mp_media_delivery_versions"
            referencedColumns: [
              "id",
              "tenant_id",
              "store_id",
              "stay_id",
              "vin",
              "channel",
              "profile",
              "revision",
            ]
          },
        ]
      }
      mp_media_delivery_versions: {
        Row: {
          action: string
          actor_id: string
          background_review_id: string | null
          channel: string
          created_at: string
          id: string
          master_review_id: string | null
          media_revision: string
          policy_revision: string
          previous_version_id: string | null
          profile: string
          publication_revision: string
          reason: string
          rendition_id: string | null
          rendition_review_id: string | null
          revision: number
          settings_revision: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          background_review_id?: string | null
          channel: string
          created_at?: string
          id?: string
          master_review_id?: string | null
          media_revision: string
          policy_revision: string
          previous_version_id?: string | null
          profile: string
          publication_revision: string
          reason: string
          rendition_id?: string | null
          rendition_review_id?: string | null
          revision: number
          settings_revision: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          vin: string
        }
        Update: {
          action?: string
          actor_id?: string
          background_review_id?: string | null
          channel?: string
          created_at?: string
          id?: string
          master_review_id?: string | null
          media_revision?: string
          policy_revision?: string
          previous_version_id?: string | null
          profile?: string
          publication_revision?: string
          reason?: string
          rendition_id?: string | null
          rendition_review_id?: string | null
          revision?: number
          settings_revision?: string
          source_revision?: string
          stay_id?: string
          store_id?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_delivery_versions_background_review_id_fkey"
            columns: ["background_review_id"]
            isOneToOne: false
            referencedRelation: "mp_media_review_decisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_delivery_versions_master_review_id_fkey"
            columns: ["master_review_id"]
            isOneToOne: false
            referencedRelation: "mp_media_review_decisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_delivery_versions_previous_version_id_tenant_id_s_fkey"
            columns: [
              "previous_version_id",
              "tenant_id",
              "store_id",
              "stay_id",
              "vin",
              "channel",
              "profile",
            ]
            isOneToOne: false
            referencedRelation: "mp_media_delivery_versions"
            referencedColumns: [
              "id",
              "tenant_id",
              "store_id",
              "stay_id",
              "vin",
              "channel",
              "profile",
            ]
          },
          {
            foreignKeyName: "mp_media_delivery_versions_rendition_id_tenant_id_store_id_fkey"
            columns: [
              "rendition_id",
              "tenant_id",
              "store_id",
              "stay_id",
              "vin",
              "channel",
              "profile",
            ]
            isOneToOne: false
            referencedRelation: "mp_media_renditions"
            referencedColumns: [
              "id",
              "tenant_id",
              "store_id",
              "stay_id",
              "vin",
              "channel",
              "profile",
            ]
          },
          {
            foreignKeyName: "mp_media_delivery_versions_rendition_review_id_fkey"
            columns: ["rendition_review_id"]
            isOneToOne: false
            referencedRelation: "mp_media_review_decisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_delivery_versions_stay_id_tenant_id_store_id_vin_fkey"
            columns: ["stay_id", "tenant_id", "store_id", "vin"]
            isOneToOne: false
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id", "tenant_id", "store_id", "vin"]
          },
        ]
      }
      mp_media_jobs: {
        Row: {
          actual_cost_cents: number | null
          attempt: number
          candidate_channel: string | null
          candidate_custody_seq: number | null
          candidate_source_kind: string | null
          created_at: string
          dispatch_key: string | null
          dispatched_at: string | null
          id: string
          identity_sha: string
          lease_token: string | null
          lease_until: string | null
          max_cost_cents: number
          media_revision: string
          operation: string
          period_start: string
          policy_revision: string
          provider_id: string | null
          publication_revision: string
          receipt_ref: string | null
          reservation_cents: number
          result_object_id: string | null
          result_sha: string | null
          settings_revision: string
          source_revision: string
          state: string
          stay_id: string
          store_id: string
          tenant_id: string
          trigger_kind: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          actual_cost_cents?: number | null
          attempt?: number
          candidate_channel?: string | null
          candidate_custody_seq?: number | null
          candidate_source_kind?: string | null
          created_at?: string
          dispatch_key?: string | null
          dispatched_at?: string | null
          id?: string
          identity_sha: string
          lease_token?: string | null
          lease_until?: string | null
          max_cost_cents: number
          media_revision: string
          operation: string
          period_start: string
          policy_revision: string
          provider_id?: string | null
          publication_revision: string
          receipt_ref?: string | null
          reservation_cents: number
          result_object_id?: string | null
          result_sha?: string | null
          settings_revision: string
          source_revision: string
          state?: string
          stay_id: string
          store_id: string
          tenant_id: string
          trigger_kind: string
          vin: string
        }
        Update: {
          actual_cost_cents?: number | null
          attempt?: number
          candidate_channel?: string | null
          candidate_custody_seq?: number | null
          candidate_source_kind?: string | null
          created_at?: string
          dispatch_key?: string | null
          dispatched_at?: string | null
          id?: string
          identity_sha?: string
          lease_token?: string | null
          lease_until?: string | null
          max_cost_cents?: number
          media_revision?: string
          operation?: string
          period_start?: string
          policy_revision?: string
          provider_id?: string | null
          publication_revision?: string
          receipt_ref?: string | null
          reservation_cents?: number
          result_object_id?: string | null
          result_sha?: string | null
          settings_revision?: string
          source_revision?: string
          state?: string
          stay_id?: string
          store_id?: string
          tenant_id?: string
          trigger_kind?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_jobs_result_object_id_tenant_id_result_sha_fkey"
            columns: ["result_object_id", "tenant_id", "result_sha"]
            isOneToOne: false
            referencedRelation: "mp_media_objects"
            referencedColumns: ["id", "tenant_id", "sha256"]
          },
          {
            foreignKeyName: "mp_media_jobs_stay_id_tenant_id_store_id_vin_fkey"
            columns: ["stay_id", "tenant_id", "store_id", "vin"]
            isOneToOne: false
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id", "tenant_id", "store_id", "vin"]
          },
          {
            foreignKeyName: "mp_media_jobs_tenant_id_store_id_period_start_fkey"
            columns: ["tenant_id", "store_id", "period_start"]
            isOneToOne: false
            referencedRelation: "mp_media_budgets"
            referencedColumns: ["tenant_id", "store_id", "period_start"]
          },
        ]
      }
      mp_media_local_release: {
        Row: {
          actor_id: string
          background_review_id: string
          configuration_sha: string | null
          created_at: string
          evidence_ref: string
          evidence_sha: string
          job_id: string
          master_review_id: string
          object_sha: string
          reason: string
          rendition_id: string
          rendition_review_id: string
          stay_id: string
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          background_review_id: string
          configuration_sha?: string | null
          created_at?: string
          evidence_ref: string
          evidence_sha: string
          job_id: string
          master_review_id: string
          object_sha: string
          reason: string
          rendition_id: string
          rendition_review_id: string
          stay_id: string
          store_id: string
          tenant_id: string
        }
        Update: {
          actor_id?: string
          background_review_id?: string
          configuration_sha?: string | null
          created_at?: string
          evidence_ref?: string
          evidence_sha?: string
          job_id?: string
          master_review_id?: string
          object_sha?: string
          reason?: string
          rendition_id?: string
          rendition_review_id?: string
          stay_id?: string
          store_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_local_release_background_review_id_fkey"
            columns: ["background_review_id"]
            isOneToOne: false
            referencedRelation: "mp_media_review_decisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_local_release_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "mp_media_result_intake"
            referencedColumns: ["job_id"]
          },
          {
            foreignKeyName: "mp_media_local_release_master_review_id_fkey"
            columns: ["master_review_id"]
            isOneToOne: false
            referencedRelation: "mp_media_review_decisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_local_release_rendition_id_tenant_id_object_sha_fkey"
            columns: ["rendition_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_media_renditions"
            referencedColumns: ["id", "tenant_id", "object_sha"]
          },
          {
            foreignKeyName: "mp_media_local_release_rendition_review_id_fkey"
            columns: ["rendition_review_id"]
            isOneToOne: false
            referencedRelation: "mp_media_review_decisions"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_media_objects: {
        Row: {
          byte_count: number
          created_at: string
          height: number
          id: string
          mime_type: string
          sha256: string
          storage_key: string
          tenant_id: string
          verified_at: string
          width: number
        }
        ComputedFields: never
        Insert: {
          byte_count: number
          created_at?: string
          height: number
          id?: string
          mime_type: string
          sha256: string
          storage_key: string
          tenant_id: string
          verified_at: string
          width: number
        }
        Update: {
          byte_count?: number
          created_at?: string
          height?: number
          id?: string
          mime_type?: string
          sha256?: string
          storage_key?: string
          tenant_id?: string
          verified_at?: string
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_objects_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_objects_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_media_platform_control: {
        Row: {
          delivery: boolean
          enabled: boolean
          paid_generation: boolean
          preparation: boolean
          revision: number
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          delivery?: boolean
          enabled?: boolean
          paid_generation?: boolean
          preparation?: boolean
          revision?: number
          singleton?: boolean
        }
        Update: {
          delivery?: boolean
          enabled?: boolean
          paid_generation?: boolean
          preparation?: boolean
          revision?: number
          singleton?: boolean
        }
        Relationships: []
      }
      mp_media_platform_policy: {
        Row: {
          authorized_channels: string[]
          condition_cpo: boolean
          condition_new: boolean
          condition_used: boolean
          default_cpo_mode: string
          default_new_mode: string
          default_season_mode: string
          default_used_mode: string
          emergency_shutdown: boolean
          revision: number
          singleton: boolean
        }
        ComputedFields: never
        Insert: {
          authorized_channels?: string[]
          condition_cpo?: boolean
          condition_new?: boolean
          condition_used?: boolean
          default_cpo_mode?: string
          default_new_mode?: string
          default_season_mode?: string
          default_used_mode?: string
          emergency_shutdown?: boolean
          revision?: number
          singleton?: boolean
        }
        Update: {
          authorized_channels?: string[]
          condition_cpo?: boolean
          condition_new?: boolean
          condition_used?: boolean
          default_cpo_mode?: string
          default_new_mode?: string
          default_season_mode?: string
          default_used_mode?: string
          emergency_shutdown?: boolean
          revision?: number
          singleton?: boolean
        }
        Relationships: []
      }
      mp_media_renditions: {
        Row: {
          background_id: string
          background_sha: string
          channel: string
          compositor_revision: string
          created_at: string
          family: string
          id: string
          identity_sha: string
          master_id: string
          master_sha: string
          media_revision: string
          object_id: string
          object_sha: string
          profile: string
          publication_revision: string
          sign_revision: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          background_id: string
          background_sha: string
          channel: string
          compositor_revision: string
          created_at?: string
          family: string
          id?: string
          identity_sha: string
          master_id: string
          master_sha: string
          media_revision: string
          object_id: string
          object_sha: string
          profile: string
          publication_revision: string
          sign_revision: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          vin: string
        }
        Update: {
          background_id?: string
          background_sha?: string
          channel?: string
          compositor_revision?: string
          created_at?: string
          family?: string
          id?: string
          identity_sha?: string
          master_id?: string
          master_sha?: string
          media_revision?: string
          object_id?: string
          object_sha?: string
          profile?: string
          publication_revision?: string
          sign_revision?: string
          source_revision?: string
          stay_id?: string
          store_id?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_renditions_background_id_tenant_id_background_sha_fkey"
            columns: ["background_id", "tenant_id", "background_sha"]
            isOneToOne: false
            referencedRelation: "mp_background_masters"
            referencedColumns: ["id", "tenant_id", "object_sha"]
          },
          {
            foreignKeyName: "mp_media_renditions_master_id_tenant_id_master_sha_fkey"
            columns: ["master_id", "tenant_id", "master_sha"]
            isOneToOne: false
            referencedRelation: "mp_vehicle_masters"
            referencedColumns: ["id", "tenant_id", "object_sha"]
          },
          {
            foreignKeyName: "mp_media_renditions_object_id_tenant_id_object_sha_fkey"
            columns: ["object_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_media_objects"
            referencedColumns: ["id", "tenant_id", "sha256"]
          },
          {
            foreignKeyName: "mp_media_renditions_stay_id_tenant_id_store_id_vin_fkey"
            columns: ["stay_id", "tenant_id", "store_id", "vin"]
            isOneToOne: false
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id", "tenant_id", "store_id", "vin"]
          },
        ]
      }
      mp_media_request_grants: {
        Row: {
          audience: string
          channel: string
          created_at: string
          environment: string
          expires_at: string
          id: string
          issuer: string
          profile: string
          revision: number
          status: string
          stay_id: string
          store_id: string
          tenant_id: string
          version_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          channel: string
          created_at?: string
          environment: string
          expires_at: string
          id?: string
          issuer: string
          profile: string
          revision?: number
          status?: string
          stay_id: string
          store_id: string
          tenant_id: string
          version_id: string
          vin: string
        }
        Update: {
          audience?: string
          channel?: string
          created_at?: string
          environment?: string
          expires_at?: string
          id?: string
          issuer?: string
          profile?: string
          revision?: number
          status?: string
          stay_id?: string
          store_id?: string
          tenant_id?: string
          version_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_request_grants_stay_id_tenant_id_store_id_vin_fkey"
            columns: ["stay_id", "tenant_id", "store_id", "vin"]
            isOneToOne: false
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id", "tenant_id", "store_id", "vin"]
          },
        ]
      }
      mp_media_result_intake: {
        Row: {
          created_at: string
          disposition: string
          job_id: string
          object_id: string
          object_sha: string
          period_start: string
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          disposition: string
          job_id: string
          object_id: string
          object_sha: string
          period_start: string
          store_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          disposition?: string
          job_id?: string
          object_id?: string
          object_sha?: string
          period_start?: string
          store_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_result_intake_job_id_tenant_id_store_id_period_st_fkey"
            columns: ["job_id", "tenant_id", "store_id", "period_start"]
            isOneToOne: false
            referencedRelation: "mp_media_jobs"
            referencedColumns: ["id", "tenant_id", "store_id", "period_start"]
          },
          {
            foreignKeyName: "mp_media_result_intake_object_id_tenant_id_object_sha_fkey"
            columns: ["object_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_media_objects"
            referencedColumns: ["id", "tenant_id", "sha256"]
          },
        ]
      }
      mp_media_review_decisions: {
        Row: {
          background_id: string | null
          decision: string
          decision_revision: number
          evidence_ref: string
          id: string
          master_id: string | null
          object_sha: string
          policy_revision: string
          rendition_id: string | null
          reviewed_at: string
          reviewer_id: string
          rights_valid_until: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          background_id?: string | null
          decision: string
          decision_revision: number
          evidence_ref: string
          id?: string
          master_id?: string | null
          object_sha: string
          policy_revision: string
          rendition_id?: string | null
          reviewed_at?: string
          reviewer_id: string
          rights_valid_until?: string | null
          tenant_id: string
        }
        Update: {
          background_id?: string | null
          decision?: string
          decision_revision?: number
          evidence_ref?: string
          id?: string
          master_id?: string | null
          object_sha?: string
          policy_revision?: string
          rendition_id?: string | null
          reviewed_at?: string
          reviewer_id?: string
          rights_valid_until?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_review_decisions_background_id_tenant_id_object_s_fkey"
            columns: ["background_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_background_masters"
            referencedColumns: ["id", "tenant_id", "object_sha"]
          },
          {
            foreignKeyName: "mp_media_review_decisions_master_id_tenant_id_object_sha_fkey"
            columns: ["master_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_vehicle_masters"
            referencedColumns: ["id", "tenant_id", "object_sha"]
          },
          {
            foreignKeyName: "mp_media_review_decisions_rendition_id_tenant_id_object_sh_fkey"
            columns: ["rendition_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_media_renditions"
            referencedColumns: ["id", "tenant_id", "object_sha"]
          },
          {
            foreignKeyName: "mp_media_review_decisions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_review_decisions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_media_rooftop_control: {
        Row: {
          cpo: boolean
          customer_room: boolean
          enabled: boolean
          geographic: boolean
          inventory_feed: boolean
          marketing: boolean
          marketpass: boolean
          my_domain_inventory: boolean
          paid_generation: boolean
          preparation: boolean
          representative_used: boolean
          revision: number
          seasonal: boolean
          store_id: string
          tenant_id: string
          used_enhancement: boolean
          website_inventory: boolean
        }
        ComputedFields: never
        Insert: {
          cpo?: boolean
          customer_room?: boolean
          enabled?: boolean
          geographic?: boolean
          inventory_feed?: boolean
          marketing?: boolean
          marketpass?: boolean
          my_domain_inventory?: boolean
          paid_generation?: boolean
          preparation?: boolean
          representative_used?: boolean
          revision?: number
          seasonal?: boolean
          store_id: string
          tenant_id: string
          used_enhancement?: boolean
          website_inventory?: boolean
        }
        Update: {
          cpo?: boolean
          customer_room?: boolean
          enabled?: boolean
          geographic?: boolean
          inventory_feed?: boolean
          marketing?: boolean
          marketpass?: boolean
          my_domain_inventory?: boolean
          paid_generation?: boolean
          preparation?: boolean
          representative_used?: boolean
          revision?: number
          seasonal?: boolean
          store_id?: string
          tenant_id?: string
          used_enhancement?: boolean
          website_inventory?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_rooftop_control_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_rooftop_control_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_rooftop_control_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_media_rooftop_privilege: {
        Row: {
          cinematic: boolean
          held_flags: Json | null
          retail_inventory: boolean
          revision: number
          status: string
          store_id: string
          tenant_id: string
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          cinematic?: boolean
          held_flags?: Json | null
          retail_inventory?: boolean
          revision: number
          status: string
          store_id: string
          tenant_id: string
          updated_at?: string
          updated_by: string
        }
        Update: {
          cinematic?: boolean
          held_flags?: Json | null
          retail_inventory?: boolean
          revision?: number
          status?: string
          store_id?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_media_rooftop_privilege_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_rooftop_privilege_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_media_rooftop_privilege_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_rooftop_climate: {
        Row: {
          country_code: string
          evidence_source: string
          latitude: number
          longitude: number
          region: string
          revision: number
          signage_revision: number
          state_code: string
          store_id: string
          tenant_id: string
          timezone: string
          verified_at: string
          verified_by: string
        }
        ComputedFields: never
        Insert: {
          country_code: string
          evidence_source: string
          latitude: number
          longitude: number
          region: string
          revision: number
          signage_revision: number
          state_code: string
          store_id: string
          tenant_id: string
          timezone: string
          verified_at: string
          verified_by: string
        }
        Update: {
          country_code?: string
          evidence_source?: string
          latitude?: number
          longitude?: number
          region?: string
          revision?: number
          signage_revision?: number
          state_code?: string
          store_id?: string
          tenant_id?: string
          timezone?: string
          verified_at?: string
          verified_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_rooftop_climate_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: true
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_rooftop_climate_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_rooftop_climate_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_rooftop_climate_audit: {
        Row: {
          actor_id: string | null
          after_state: NonNullable<Json>
          before_state: Json | null
          reason: string
          recorded_at: string
          revision: number
          seq: number
          store_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          after_state: NonNullable<Json>
          before_state?: Json | null
          reason: string
          recorded_at?: string
          revision: number
          seq?: number
          store_id: string
          tenant_id: string
        }
        Update: {
          actor_id?: string | null
          after_state?: NonNullable<Json>
          before_state?: Json | null
          reason?: string
          recorded_at?: string
          revision?: number
          seq?: number
          store_id?: string
          tenant_id?: string
        }
        Relationships: []
      }
      mp_snapshot_content: {
        Row: {
          body: NonNullable<Json>
          contract_version: string
          created_at: string
          expires_at: string
          revision: number
          sha: string
          stay_id: string
        }
        ComputedFields: never
        Insert: {
          body: NonNullable<Json>
          contract_version: string
          created_at?: string
          expires_at: string
          revision: number
          sha: string
          stay_id: string
        }
        Update: {
          body?: NonNullable<Json>
          contract_version?: string
          created_at?: string
          expires_at?: string
          revision?: number
          sha?: string
          stay_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_snapshot_content_stay_id_fkey"
            columns: ["stay_id"]
            isOneToOne: false
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_snapshot_controls: {
        Row: {
          id: boolean
          producing_paused: boolean
          serving_paused: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: boolean
          producing_paused?: boolean
          serving_paused?: boolean
          updated_at?: string
        }
        Update: {
          id?: boolean
          producing_paused?: boolean
          serving_paused?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      mp_snapshot_outbox: {
        Row: {
          attempts: number
          claim_token: string | null
          claimed_until: string | null
          next_attempt_at: string
          reason: string
          requested_at: string
          seq: number
          stay_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          claim_token?: string | null
          claimed_until?: string | null
          next_attempt_at?: string
          reason: string
          requested_at?: string
          seq?: number
          stay_id: string
        }
        Update: {
          attempts?: number
          claim_token?: string | null
          claimed_until?: string | null
          next_attempt_at?: string
          reason?: string
          requested_at?: string
          seq?: number
          stay_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_snapshot_outbox_stay_id_fkey"
            columns: ["stay_id"]
            isOneToOne: true
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id"]
          },
        ]
      }
      mp_snapshot_state: {
        Row: {
          custody_seq: number
          media_revision: string
          publication_revision: string
          ready_sha: string | null
          revision: number
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          custody_seq: number
          media_revision: string
          publication_revision: string
          ready_sha?: string | null
          revision: number
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          vin: string
        }
        Update: {
          custody_seq?: number
          media_revision?: string
          publication_revision?: string
          ready_sha?: string | null
          revision?: number
          source_revision?: string
          stay_id?: string
          store_id?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "mp_ready_content_fk"
            columns: ["stay_id", "revision", "ready_sha"]
            isOneToOne: false
            referencedRelation: "mp_snapshot_content"
            referencedColumns: ["stay_id", "revision", "sha"]
          },
          {
            foreignKeyName: "mp_snapshot_state_stay_id_tenant_id_store_id_vin_fkey"
            columns: ["stay_id", "tenant_id", "store_id", "vin"]
            isOneToOne: false
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id", "tenant_id", "store_id", "vin"]
          },
        ]
      }
      mp_vehicle_masters: {
        Row: {
          camera_revision: string
          created_at: string
          design_revision: string
          exact_configuration_sha: string | null
          id: string
          identity_sha: string
          lighting: string
          object_id: string
          object_sha: string
          processor_revision: string
          rights_evidence_ref: string
          source_kind: string
          source_sha: string
          stay_id: string | null
          store_id: string | null
          tenant_id: string
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          camera_revision: string
          created_at?: string
          design_revision: string
          exact_configuration_sha?: string | null
          id?: string
          identity_sha: string
          lighting: string
          object_id: string
          object_sha: string
          processor_revision: string
          rights_evidence_ref: string
          source_kind: string
          source_sha: string
          stay_id?: string | null
          store_id?: string | null
          tenant_id: string
          vin?: string | null
        }
        Update: {
          camera_revision?: string
          created_at?: string
          design_revision?: string
          exact_configuration_sha?: string | null
          id?: string
          identity_sha?: string
          lighting?: string
          object_id?: string
          object_sha?: string
          processor_revision?: string
          rights_evidence_ref?: string
          source_kind?: string
          source_sha?: string
          stay_id?: string | null
          store_id?: string | null
          tenant_id?: string
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mp_vehicle_masters_object_id_tenant_id_object_sha_fkey"
            columns: ["object_id", "tenant_id", "object_sha"]
            isOneToOne: false
            referencedRelation: "mp_media_objects"
            referencedColumns: ["id", "tenant_id", "sha256"]
          },
          {
            foreignKeyName: "mp_vehicle_masters_stay_id_tenant_id_store_id_vin_fkey"
            columns: ["stay_id", "tenant_id", "store_id", "vin"]
            isOneToOne: false
            referencedRelation: "mp_inventory_stays"
            referencedColumns: ["id", "tenant_id", "store_id", "vin"]
          },
          {
            foreignKeyName: "mp_vehicle_masters_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mp_vehicle_masters_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      neovin_snapshots: {
        Row: {
          endpoint: string | null
          fetched_at: string
          http_status: number | null
          id: string
          payload: NonNullable<Json>
          payload_hash: string | null
          raw_key_count: number | null
          tenant_id: string | null
          vehicle_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          endpoint?: string | null
          fetched_at?: string
          http_status?: number | null
          id?: string
          payload: NonNullable<Json>
          payload_hash?: string | null
          raw_key_count?: number | null
          tenant_id?: string | null
          vehicle_id?: string | null
          vin: string
        }
        Update: {
          endpoint?: string | null
          fetched_at?: string
          http_status?: number | null
          id?: string
          payload?: NonNullable<Json>
          payload_hash?: string | null
          raw_key_count?: number | null
          tenant_id?: string | null
          vehicle_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "neovin_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "neovin_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "neovin_snapshots_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      oem_brochure_links: {
        Row: {
          cover_generated_at: string | null
          cover_mime: string | null
          cover_page_count: number | null
          cover_status: string | null
          cover_storage_bucket: string | null
          cover_storage_path: string | null
          created_at: string
          id: string
          make: string
          model: string
          source: string
          title: string | null
          updated_at: string
          url: string
          verified_at: string | null
          year: number | null
        }
        ComputedFields: never
        Insert: {
          cover_generated_at?: string | null
          cover_mime?: string | null
          cover_page_count?: number | null
          cover_status?: string | null
          cover_storage_bucket?: string | null
          cover_storage_path?: string | null
          created_at?: string
          id?: string
          make: string
          model: string
          source?: string
          title?: string | null
          updated_at?: string
          url: string
          verified_at?: string | null
          year?: number | null
        }
        Update: {
          cover_generated_at?: string | null
          cover_mime?: string | null
          cover_page_count?: number | null
          cover_status?: string | null
          cover_storage_bucket?: string | null
          cover_storage_path?: string | null
          created_at?: string
          id?: string
          make?: string
          model?: string
          source?: string
          title?: string | null
          updated_at?: string
          url?: string
          verified_at?: string | null
          year?: number | null
        }
        Relationships: []
      }
      oem_distribution_blocks: {
        Row: {
          blocked_by: string | null
          brand: string
          created_at: string
          id: string
          reason: string
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          blocked_by?: string | null
          brand: string
          created_at?: string
          id?: string
          reason: string
          tenant_id?: string | null
        }
        Update: {
          blocked_by?: string | null
          brand?: string
          created_at?: string
          id?: string
          reason?: string
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "oem_distribution_blocks_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oem_distribution_blocks_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      oem_distribution_events: {
        Row: {
          brand: string
          decided_at: string
          decided_by: string | null
          decision: string
          document_kind: string
          evidence: NonNullable<Json>
          gate_version: number
          id: string
          source_url: string | null
          store_id: string | null
          stored_path: string | null
          tenant_id: string
          vehicle_listing_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          brand: string
          decided_at?: string
          decided_by?: string | null
          decision: string
          document_kind: string
          evidence?: NonNullable<Json>
          gate_version?: number
          id?: string
          source_url?: string | null
          store_id?: string | null
          stored_path?: string | null
          tenant_id: string
          vehicle_listing_id?: string | null
          vin: string
        }
        Update: {
          brand?: string
          decided_at?: string
          decided_by?: string | null
          decision?: string
          document_kind?: string
          evidence?: NonNullable<Json>
          gate_version?: number
          id?: string
          source_url?: string | null
          store_id?: string | null
          stored_path?: string | null
          tenant_id?: string
          vehicle_listing_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "oem_distribution_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oem_distribution_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      oem_document_copy_attempts: {
        Row: {
          attempts: number
          brand: string
          brand_key: string
          created_at: string
          detail: string | null
          document_kind: string
          id: string
          last_attempt_at: string
          model: string
          model_key: string
          model_year: number | null
          outcome: string
          resolved_at: string | null
          source_url: string | null
          tenant_id: string
          year_key: number
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          brand: string
          brand_key: string
          created_at?: string
          detail?: string | null
          document_kind: string
          id?: string
          last_attempt_at?: string
          model: string
          model_key: string
          model_year?: number | null
          outcome: string
          resolved_at?: string | null
          source_url?: string | null
          tenant_id: string
          year_key?: number
        }
        Update: {
          attempts?: number
          brand?: string
          brand_key?: string
          created_at?: string
          detail?: string | null
          document_kind?: string
          id?: string
          last_attempt_at?: string
          model?: string
          model_key?: string
          model_year?: number | null
          outcome?: string
          resolved_at?: string | null
          source_url?: string | null
          tenant_id?: string
          year_key?: number
        }
        Relationships: [
          {
            foreignKeyName: "oem_document_copy_attempts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oem_document_copy_attempts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      oem_hosted_documents: {
        Row: {
          authorised_by: string
          brand: string
          byte_size: number | null
          content_type: string | null
          document_kind: string
          id: string
          model: string
          model_year: number | null
          source_url: string
          storage_path: string
          stored_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          authorised_by: string
          brand: string
          byte_size?: number | null
          content_type?: string | null
          document_kind: string
          id?: string
          model: string
          model_year?: number | null
          source_url: string
          storage_path: string
          stored_at?: string
          tenant_id: string
        }
        Update: {
          authorised_by?: string
          brand?: string
          byte_size?: number | null
          content_type?: string | null
          document_kind?: string
          id?: string
          model?: string
          model_year?: number | null
          source_url?: string
          storage_path?: string
          stored_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "oem_hosted_documents_authorised_by_fkey"
            columns: ["authorised_by"]
            isOneToOne: false
            referencedRelation: "oem_distribution_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oem_hosted_documents_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oem_hosted_documents_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      oem_owners_manual_links: {
        Row: {
          cover_generated_at: string | null
          cover_mime: string | null
          cover_page_count: number | null
          cover_status: string | null
          cover_storage_bucket: string | null
          cover_storage_path: string | null
          created_at: string
          id: string
          make: string
          model: string
          source: string
          title: string | null
          updated_at: string
          url: string
          verified_at: string | null
          year: number | null
        }
        ComputedFields: never
        Insert: {
          cover_generated_at?: string | null
          cover_mime?: string | null
          cover_page_count?: number | null
          cover_status?: string | null
          cover_storage_bucket?: string | null
          cover_storage_path?: string | null
          created_at?: string
          id?: string
          make: string
          model: string
          source?: string
          title?: string | null
          updated_at?: string
          url: string
          verified_at?: string | null
          year?: number | null
        }
        Update: {
          cover_generated_at?: string | null
          cover_mime?: string | null
          cover_page_count?: number | null
          cover_status?: string | null
          cover_storage_bucket?: string | null
          cover_storage_path?: string | null
          created_at?: string
          id?: string
          make?: string
          model?: string
          source?: string
          title?: string | null
          updated_at?: string
          url?: string
          verified_at?: string | null
          year?: number | null
        }
        Relationships: []
      }
      oem_packet_backfill_attempts: {
        Row: {
          attempts: number
          created_at: string
          detail: string | null
          id: string
          kind: string
          last_attempt_at: string
          make: string
          make_key: string
          model: string
          model_key: string
          outcome: string
          year: number | null
          year_key: number
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          detail?: string | null
          id?: string
          kind: string
          last_attempt_at?: string
          make: string
          make_key: string
          model: string
          model_key: string
          outcome: string
          year?: number | null
          year_key?: number
        }
        Update: {
          attempts?: number
          created_at?: string
          detail?: string | null
          id?: string
          kind?: string
          last_attempt_at?: string
          make?: string
          make_key?: string
          model?: string
          model_key?: string
          outcome?: string
          year?: number | null
          year_key?: number
        }
        Relationships: []
      }
      onboarding_profiles: {
        Row: {
          billing: NonNullable<Json>
          completed_at: string | null
          created_at: string
          display_name: string | null
          last_synced_at: string | null
          lead_preferences: NonNullable<Json>
          logo_url: string | null
          phone: string | null
          primary_color: string | null
          secondary_color: string | null
          source: string
          stores: NonNullable<Json>
          tagline: string | null
          tenant_id: string
          updated_at: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          billing?: NonNullable<Json>
          completed_at?: string | null
          created_at?: string
          display_name?: string | null
          last_synced_at?: string | null
          lead_preferences?: NonNullable<Json>
          logo_url?: string | null
          phone?: string | null
          primary_color?: string | null
          secondary_color?: string | null
          source?: string
          stores?: NonNullable<Json>
          tagline?: string | null
          tenant_id: string
          updated_at?: string
          website?: string | null
        }
        Update: {
          billing?: NonNullable<Json>
          completed_at?: string | null
          created_at?: string
          display_name?: string | null
          last_synced_at?: string | null
          lead_preferences?: NonNullable<Json>
          logo_url?: string | null
          phone?: string | null
          primary_color?: string | null
          secondary_color?: string | null
          source?: string
          stores?: NonNullable<Json>
          tagline?: string | null
          tenant_id?: string
          updated_at?: string
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "onboarding_profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      passport_delivery_settings: {
        Row: {
          allow_customer_visible_reconditioning_notes: boolean
          allow_customer_visible_service_photos: boolean
          allow_trade_value_cta: boolean
          autocurb_trade_enabled: boolean
          autocurb_trade_url: string | null
          create_lead: boolean
          created_at: string
          email_intro_template: string
          email_subject_template: string
          enable_reconditioning_workflow: boolean
          enable_used_car_service_inspection: boolean
          enabled: boolean
          id: string
          metadata: NonNullable<Json>
          notify_sales_team: boolean
          require_customer_name: boolean
          require_manager_approval_for_passport_proof: boolean
          require_phone: boolean
          require_sms_verification: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allow_customer_visible_reconditioning_notes?: boolean
          allow_customer_visible_service_photos?: boolean
          allow_trade_value_cta?: boolean
          autocurb_trade_enabled?: boolean
          autocurb_trade_url?: string | null
          create_lead?: boolean
          created_at?: string
          email_intro_template?: string
          email_subject_template?: string
          enable_reconditioning_workflow?: boolean
          enable_used_car_service_inspection?: boolean
          enabled?: boolean
          id?: string
          metadata?: NonNullable<Json>
          notify_sales_team?: boolean
          require_customer_name?: boolean
          require_manager_approval_for_passport_proof?: boolean
          require_phone?: boolean
          require_sms_verification?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          allow_customer_visible_reconditioning_notes?: boolean
          allow_customer_visible_service_photos?: boolean
          allow_trade_value_cta?: boolean
          autocurb_trade_enabled?: boolean
          autocurb_trade_url?: string | null
          create_lead?: boolean
          created_at?: string
          email_intro_template?: string
          email_subject_template?: string
          enable_reconditioning_workflow?: boolean
          enable_used_car_service_inspection?: boolean
          enabled?: boolean
          id?: string
          metadata?: NonNullable<Json>
          notify_sales_team?: boolean
          require_customer_name?: boolean
          require_manager_approval_for_passport_proof?: boolean
          require_phone?: boolean
          require_sms_verification?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      passport_document_delivery_outbox: {
        Row: {
          attempts: number
          channel: string
          created_at: string
          error: string | null
          id: string
          last_attempt_at: string | null
          max_attempts: number
          next_attempt_at: string
          payload: NonNullable<Json>
          provider: string | null
          provider_message_id: string | null
          recipient: string | null
          request_id: string
          sent_at: string | null
          status: string
          subject: string | null
          tenant_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          channel?: string
          created_at?: string
          error?: string | null
          id?: string
          last_attempt_at?: string | null
          max_attempts?: number
          next_attempt_at?: string
          payload?: NonNullable<Json>
          provider?: string | null
          provider_message_id?: string | null
          recipient?: string | null
          request_id: string
          sent_at?: string | null
          status?: string
          subject?: string | null
          tenant_id?: string | null
          updated_at?: string
        }
        Update: {
          attempts?: number
          channel?: string
          created_at?: string
          error?: string | null
          id?: string
          last_attempt_at?: string | null
          max_attempts?: number
          next_attempt_at?: string
          payload?: NonNullable<Json>
          provider?: string | null
          provider_message_id?: string | null
          recipient?: string | null
          request_id?: string
          sent_at?: string | null
          status?: string
          subject?: string | null
          tenant_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "passport_document_delivery_outbox_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "passport_document_delivery_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      passport_document_delivery_requests: {
        Row: {
          autocurb_handoff: NonNullable<Json>
          created_at: string
          customer_email: string
          customer_name: string | null
          customer_phone: string | null
          customer_trade_intent: NonNullable<Json>
          delivered_at: string | null
          delivery_status: string
          id: string
          ip_address: unknown
          landing_url: string | null
          lead_status: string
          metadata: NonNullable<Json>
          packet_id: string | null
          qr_token: string | null
          referrer: string | null
          requested_at: string
          requested_documents: NonNullable<Json>
          session_id: string | null
          source: string
          stock: string | null
          store_id: string | null
          tenant_id: string | null
          updated_at: string
          user_agent: string | null
          vehicle_id: string | null
          vehicle_of_interest: NonNullable<Json>
          verification_required: boolean
          verification_status: string
          verified_at: string | null
          vin: string | null
          visitor_id: string | null
        }
        ComputedFields: never
        Insert: {
          autocurb_handoff?: NonNullable<Json>
          created_at?: string
          customer_email: string
          customer_name?: string | null
          customer_phone?: string | null
          customer_trade_intent?: NonNullable<Json>
          delivered_at?: string | null
          delivery_status?: string
          id?: string
          ip_address?: unknown
          landing_url?: string | null
          lead_status?: string
          metadata?: NonNullable<Json>
          packet_id?: string | null
          qr_token?: string | null
          referrer?: string | null
          requested_at?: string
          requested_documents?: NonNullable<Json>
          session_id?: string | null
          source?: string
          stock?: string | null
          store_id?: string | null
          tenant_id?: string | null
          updated_at?: string
          user_agent?: string | null
          vehicle_id?: string | null
          vehicle_of_interest?: NonNullable<Json>
          verification_required?: boolean
          verification_status?: string
          verified_at?: string | null
          vin?: string | null
          visitor_id?: string | null
        }
        Update: {
          autocurb_handoff?: NonNullable<Json>
          created_at?: string
          customer_email?: string
          customer_name?: string | null
          customer_phone?: string | null
          customer_trade_intent?: NonNullable<Json>
          delivered_at?: string | null
          delivery_status?: string
          id?: string
          ip_address?: unknown
          landing_url?: string | null
          lead_status?: string
          metadata?: NonNullable<Json>
          packet_id?: string | null
          qr_token?: string | null
          referrer?: string | null
          requested_at?: string
          requested_documents?: NonNullable<Json>
          session_id?: string | null
          source?: string
          stock?: string | null
          store_id?: string | null
          tenant_id?: string | null
          updated_at?: string
          user_agent?: string | null
          vehicle_id?: string | null
          vehicle_of_interest?: NonNullable<Json>
          verification_required?: boolean
          verification_status?: string
          verified_at?: string | null
          vin?: string | null
          visitor_id?: string | null
        }
        Relationships: []
      }
      passport_engagement: {
        Row: {
          first_at: string
          id: string
          last_at: string
          module: string
          seconds: number
          session_id: string
          slug: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          first_at?: string
          id?: string
          last_at?: string
          module: string
          seconds?: number
          session_id: string
          slug?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          first_at?: string
          id?: string
          last_at?: string
          module?: string
          seconds?: number
          session_id?: string
          slug?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: []
      }
      passport_engagement_applied: {
        Row: {
          applied_at: string
          request_key: string
          session_id: string
        }
        ComputedFields: never
        Insert: {
          applied_at?: string
          request_key: string
          session_id: string
        }
        Update: {
          applied_at?: string
          request_key?: string
          session_id?: string
        }
        Relationships: []
      }
      passport_payment_estimator_settings: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          enabled: boolean
          last_request_id: string | null
          store_id: string
          tenant_id: string
          updated_at: string
          updated_by: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          created_at?: string
          enabled?: boolean
          last_request_id?: string | null
          store_id: string
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          enabled?: boolean
          last_request_id?: string | null
          store_id?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "passport_payment_estimator_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "passport_payment_estimator_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      passport_payment_estimator_versions: {
        Row: {
          actor: string | null
          config: NonNullable<Json>
          created_at: string
          id: string
          prev_config: Json | null
          request_id: string | null
          store_id: string
          tenant_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          config: NonNullable<Json>
          created_at?: string
          id?: string
          prev_config?: Json | null
          request_id?: string | null
          store_id: string
          tenant_id: string
          version: number
        }
        Update: {
          actor?: string | null
          config?: NonNullable<Json>
          created_at?: string
          id?: string
          prev_config?: Json | null
          request_id?: string | null
          store_id?: string
          tenant_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "passport_payment_estimator_versions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "passport_payment_estimator_versions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      passport_sms_verifications: {
        Row: {
          attempts: number
          code_hash: string
          created_at: string
          expires_at: string
          id: string
          max_attempts: number
          metadata: NonNullable<Json>
          phone: string
          provider: string | null
          provider_message_id: string | null
          request_id: string
          sent_at: string
          status: string
          tenant_id: string | null
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          code_hash: string
          created_at?: string
          expires_at?: string
          id?: string
          max_attempts?: number
          metadata?: NonNullable<Json>
          phone: string
          provider?: string | null
          provider_message_id?: string | null
          request_id: string
          sent_at?: string
          status?: string
          tenant_id?: string | null
          verified_at?: string | null
        }
        Update: {
          attempts?: number
          code_hash?: string
          created_at?: string
          expires_at?: string
          id?: string
          max_attempts?: number
          metadata?: NonNullable<Json>
          phone?: string
          provider?: string | null
          provider_message_id?: string | null
          request_id?: string
          sent_at?: string
          status?: string
          tenant_id?: string | null
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "passport_sms_verifications_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "passport_document_delivery_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      pdi_signoffs: {
        Row: {
          checklist: NonNullable<Json>
          content_hash: string | null
          created_at: string
          customer_ip: string | null
          esign_consent: Json | null
          id: string
          notes: string | null
          performer_name: string | null
          performer_role: string | null
          result: string | null
          signature_data: string | null
          signed_at: string
          status: string
          tenant_id: string
          user_agent: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_listing_id: string | null
          vin: string
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          checklist?: NonNullable<Json>
          content_hash?: string | null
          created_at?: string
          customer_ip?: string | null
          esign_consent?: Json | null
          id?: string
          notes?: string | null
          performer_name?: string | null
          performer_role?: string | null
          result?: string | null
          signature_data?: string | null
          signed_at?: string
          status?: string
          tenant_id: string
          user_agent?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin: string
          ymm?: string | null
        }
        Update: {
          checklist?: NonNullable<Json>
          content_hash?: string | null
          created_at?: string
          customer_ip?: string | null
          esign_consent?: Json | null
          id?: string
          notes?: string | null
          performer_name?: string | null
          performer_role?: string | null
          result?: string | null
          signature_data?: string | null
          signed_at?: string
          status?: string
          tenant_id?: string
          user_agent?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin?: string
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pdi_signoffs_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_bundles: {
        Row: {
          created_at: string
          description: string | null
          id: string
          included_product_slugs: string[]
          name: string
          price_monthly: number
          price_yearly: number
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          included_product_slugs?: string[]
          name: string
          price_monthly?: number
          price_yearly?: number
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          included_product_slugs?: string[]
          name?: string
          price_monthly?: number
          price_yearly?: number
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      platform_products: {
        Row: {
          app_url: string | null
          created_at: string
          description: string | null
          icon_url: string | null
          id: string
          is_active: boolean
          name: string
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          app_url?: string | null
          created_at?: string
          description?: string | null
          icon_url?: string | null
          id?: string
          is_active?: boolean
          name: string
          slug: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          app_url?: string | null
          created_at?: string
          description?: string | null
          icon_url?: string | null
          id?: string
          is_active?: boolean
          name?: string
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      prep_sign_offs: {
        Row: {
          accessories_installed: NonNullable<Json>
          created_at: string
          created_by: string | null
          due_at: string | null
          foreman_ip: string | null
          foreman_name: string
          foreman_signature_data: string | null
          get_ready_record_id: string | null
          id: string
          inspection_form_type: string | null
          inspection_passed: boolean
          install_photos: NonNullable<Json>
          listing_unlocked: boolean
          notes: string | null
          rejection_reason: string | null
          signed_at: string | null
          status: string
          stock_number: string | null
          store_id: string
          tenant_id: string | null
          updated_at: string
          vehicle_file_id: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          accessories_installed?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          due_at?: string | null
          foreman_ip?: string | null
          foreman_name: string
          foreman_signature_data?: string | null
          get_ready_record_id?: string | null
          id?: string
          inspection_form_type?: string | null
          inspection_passed?: boolean
          install_photos?: NonNullable<Json>
          listing_unlocked?: boolean
          notes?: string | null
          rejection_reason?: string | null
          signed_at?: string | null
          status?: string
          stock_number?: string | null
          store_id: string
          tenant_id?: string | null
          updated_at?: string
          vehicle_file_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin: string
          ymm?: string | null
        }
        Update: {
          accessories_installed?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          due_at?: string | null
          foreman_ip?: string | null
          foreman_name?: string
          foreman_signature_data?: string | null
          get_ready_record_id?: string | null
          id?: string
          inspection_form_type?: string | null
          inspection_passed?: boolean
          install_photos?: NonNullable<Json>
          listing_unlocked?: boolean
          notes?: string | null
          rejection_reason?: string | null
          signed_at?: string | null
          status?: string
          stock_number?: string | null
          store_id?: string
          tenant_id?: string | null
          updated_at?: string
          vehicle_file_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "prep_sign_offs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prep_sign_offs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prep_sign_offs_vehicle_file_id_fkey"
            columns: ["vehicle_file_id"]
            isOneToOne: false
            referencedRelation: "vehicle_files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prep_sign_offs_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      price_watchers: {
        Row: {
          created_at: string
          email: string
          id: string
          last_notified_at: string | null
          last_price: number | null
          name: string | null
          slug: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          last_notified_at?: string | null
          last_price?: number | null
          name?: string | null
          slug?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          last_notified_at?: string | null
          last_price?: number | null
          name?: string | null
          slug?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: []
      }
      product_rules: {
        Row: {
          body_styles: string[]
          condition: string
          created_at: string
          id: string
          makes: string[]
          mileage_max: number
          models: string[]
          product_id: string
          tenant_id: string
          trims: string[]
          updated_at: string
          year_max: string
          year_min: string
        }
        ComputedFields: never
        Insert: {
          body_styles?: string[]
          condition?: string
          created_at?: string
          id?: string
          makes?: string[]
          mileage_max?: number
          models?: string[]
          product_id: string
          tenant_id: string
          trims?: string[]
          updated_at?: string
          year_max?: string
          year_min?: string
        }
        Update: {
          body_styles?: string[]
          condition?: string
          created_at?: string
          id?: string
          makes?: string[]
          mileage_max?: number
          models?: string[]
          product_id?: string
          tenant_id?: string
          trims?: string[]
          updated_at?: string
          year_max?: string
          year_min?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_rules_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_rules_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_rules_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      product_sale_mode_changes: {
        Row: {
          addendum_id: string | null
          changed_by: string
          changed_by_name: string | null
          created_at: string
          from_mode: string | null
          id: string
          product_id: string | null
          product_name: string
          signing_token: string | null
          tenant_id: string
          to_mode: string
          vehicle_vin: string | null
        }
        ComputedFields: never
        Insert: {
          addendum_id?: string | null
          changed_by?: string
          changed_by_name?: string | null
          created_at?: string
          from_mode?: string | null
          id?: string
          product_id?: string | null
          product_name: string
          signing_token?: string | null
          tenant_id: string
          to_mode: string
          vehicle_vin?: string | null
        }
        Update: {
          addendum_id?: string | null
          changed_by?: string
          changed_by_name?: string | null
          created_at?: string
          from_mode?: string | null
          id?: string
          product_id?: string | null
          product_name?: string
          signing_token?: string | null
          tenant_id?: string
          to_mode?: string
          vehicle_vin?: string | null
        }
        Relationships: []
      }
      products: {
        Row: {
          available_preinstalled: boolean
          badge_type: string
          benefit_justification: string
          benefit_justification_optional: string | null
          contract_doc_type: string | null
          contract_url: string | null
          created_at: string
          disclosure: string | null
          disclosure_optional: string | null
          id: string
          is_active: boolean
          name: string
          price: number
          price_in_advertised: boolean
          price_label: string | null
          price_tiers: Json | null
          sort_order: number
          subtitle: string | null
          tenant_id: string | null
          updated_at: string
          upgrade: Json | null
          warranty: string | null
        }
        ComputedFields: never
        Insert: {
          available_preinstalled?: boolean
          badge_type?: string
          benefit_justification?: string
          benefit_justification_optional?: string | null
          contract_doc_type?: string | null
          contract_url?: string | null
          created_at?: string
          disclosure?: string | null
          disclosure_optional?: string | null
          id?: string
          is_active?: boolean
          name: string
          price?: number
          price_in_advertised?: boolean
          price_label?: string | null
          price_tiers?: Json | null
          sort_order?: number
          subtitle?: string | null
          tenant_id?: string | null
          updated_at?: string
          upgrade?: Json | null
          warranty?: string | null
        }
        Update: {
          available_preinstalled?: boolean
          badge_type?: string
          benefit_justification?: string
          benefit_justification_optional?: string | null
          contract_doc_type?: string | null
          contract_url?: string | null
          created_at?: string
          disclosure?: string | null
          disclosure_optional?: string | null
          id?: string
          is_active?: boolean
          name?: string
          price?: number
          price_in_advertised?: boolean
          price_label?: string | null
          price_tiers?: Json | null
          sort_order?: number
          subtitle?: string | null
          tenant_id?: string | null
          updated_at?: string
          upgrade?: Json | null
          warranty?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      provider_accounts: {
        Row: {
          account_ref: string
          credential_refs: string[]
          monthly_call_quota: number
          monthly_usd_cap: number | null
          pilot_mode: boolean
          plan_name: string | null
          primary_store_holdback: number
          priority_floors: NonNullable<Json>
          protected_reserve: number
          provider: string
          provider_reported_at: string | null
          provider_reported_limit: number | null
          provider_reported_remaining: number | null
          provider_reported_used: number | null
          provider_reset_at: string | null
          rate_limit_per_minute: number
          uncertain_retry_hold_hours: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          account_ref: string
          credential_refs?: string[]
          monthly_call_quota: number
          monthly_usd_cap?: number | null
          pilot_mode?: boolean
          plan_name?: string | null
          primary_store_holdback?: number
          priority_floors?: NonNullable<Json>
          protected_reserve?: number
          provider?: string
          provider_reported_at?: string | null
          provider_reported_limit?: number | null
          provider_reported_remaining?: number | null
          provider_reported_used?: number | null
          provider_reset_at?: string | null
          rate_limit_per_minute?: number
          uncertain_retry_hold_hours?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_ref?: string
          credential_refs?: string[]
          monthly_call_quota?: number
          monthly_usd_cap?: number | null
          pilot_mode?: boolean
          plan_name?: string | null
          primary_store_holdback?: number
          priority_floors?: NonNullable<Json>
          protected_reserve?: number
          provider?: string
          provider_reported_at?: string | null
          provider_reported_limit?: number | null
          provider_reported_remaining?: number | null
          provider_reported_used?: number | null
          provider_reset_at?: string | null
          rate_limit_per_minute?: number
          uncertain_retry_hold_hours?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      provider_ai_tools: {
        Row: {
          account_ref: string
          allowed_for_automation: boolean
          label: string
          max_requests_per_invocation: number
          note: string | null
          product_keys: string[]
          staff_enabled: boolean
          tool_name: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          account_ref: string
          allowed_for_automation?: boolean
          label: string
          max_requests_per_invocation?: number
          note?: string | null
          product_keys: string[]
          staff_enabled?: boolean
          tool_name: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_ref?: string
          allowed_for_automation?: boolean
          label?: string
          max_requests_per_invocation?: number
          note?: string | null
          product_keys?: string[]
          staff_enabled?: boolean
          tool_name?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_ai_tools_account_ref_fkey"
            columns: ["account_ref"]
            isOneToOne: false
            referencedRelation: "provider_accounts"
            referencedColumns: ["account_ref"]
          },
        ]
      }
      provider_call_budgets: {
        Row: {
          enabled: boolean
          monthly_call_cap: number
          notes: string | null
          provider: string
          reserve_for_essential: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          monthly_call_cap: number
          notes?: string | null
          provider: string
          reserve_for_essential?: number
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          monthly_call_cap?: number
          notes?: string | null
          provider?: string
          reserve_for_essential?: number
          updated_at?: string
        }
        Relationships: []
      }
      provider_call_events: {
        Row: {
          at: string
          caller: string
          catalog_product: string | null
          essential: boolean
          estimated_cost_usd: number | null
          gate_version: string | null
          http_status: number | null
          id: number
          month_calls_before: number | null
          note: string | null
          outcome: string
          product: string
          provider: string
          store_id: string | null
          tenant_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          at?: string
          caller: string
          catalog_product?: string | null
          essential?: boolean
          estimated_cost_usd?: number | null
          gate_version?: string | null
          http_status?: number | null
          id?: never
          month_calls_before?: number | null
          note?: string | null
          outcome?: string
          product: string
          provider: string
          store_id?: string | null
          tenant_id?: string | null
          vin?: string | null
        }
        Update: {
          at?: string
          caller?: string
          catalog_product?: string | null
          essential?: boolean
          estimated_cost_usd?: number | null
          gate_version?: string | null
          http_status?: number | null
          id?: never
          month_calls_before?: number | null
          note?: string | null
          outcome?: string
          product?: string
          provider?: string
          store_id?: string | null
          tenant_id?: string | null
          vin?: string | null
        }
        Relationships: []
      }
      provider_field_definitions: {
        Row: {
          cadence: string
          description: string
          field_key: string
          label: string
          semantic_kind: string
        }
        ComputedFields: never
        Insert: {
          cadence: string
          description: string
          field_key: string
          label: string
          semantic_kind: string
        }
        Update: {
          cadence?: string
          description?: string
          field_key?: string
          label?: string
          semantic_kind?: string
        }
        Relationships: []
      }
      provider_gate_heartbeats: {
        Row: {
          caller: string
          gate_version: string
          last_seen: string
        }
        ComputedFields: never
        Insert: {
          caller: string
          gate_version: string
          last_seen?: string
        }
        Update: {
          caller?: string
          gate_version?: string
          last_seen?: string
        }
        Relationships: []
      }
      provider_payload_shapes: {
        Row: {
          dependency_types: NonNullable<Json>
          endpoint: string
          findings: NonNullable<Json>
          first_seen_at: string
          id: string
          key_names: string[]
          last_seen_at: string
          observations: number
          parse_failed: boolean
          provider: string
          sample_vin: string | null
          shape_hash: string
        }
        ComputedFields: never
        Insert: {
          dependency_types?: NonNullable<Json>
          endpoint: string
          findings?: NonNullable<Json>
          first_seen_at?: string
          id?: string
          key_names?: string[]
          last_seen_at?: string
          observations?: number
          parse_failed?: boolean
          provider: string
          sample_vin?: string | null
          shape_hash: string
        }
        Update: {
          dependency_types?: NonNullable<Json>
          endpoint?: string
          findings?: NonNullable<Json>
          first_seen_at?: string
          id?: string
          key_names?: string[]
          last_seen_at?: string
          observations?: number
          parse_failed?: boolean
          provider?: string
          sample_vin?: string | null
          shape_hash?: string
        }
        Relationships: []
      }
      provider_product_catalog: {
        Row: {
          account_ref: string
          billing_product: string
          billing_unit: string
          bundled_fields: string[]
          cross_store_reuse: string
          customer_display: string
          enabled: boolean
          endpoint: string
          evidence: string | null
          evidence_url: string | null
          failure_cooldown_hours: number
          failure_max_attempts: number
          freshness_days: number | null
          initial_charge_usd: number | null
          label: string
          product_key: string
          quota_units: number
          rate_status: string
          rate_usd: number | null
          repeat_allowance: number | null
          repeat_charge_policy: string
          repeat_charge_usd: number | null
          repeat_consumes_quota: string
          repeat_window_days: number | null
          retention_days: number | null
          retention_policy: string
          unavailable_cooldown_hours: number
          unavailable_max_attempts: number
          update_cadence: string
          updated_at: string
          verified_at: string | null
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          account_ref: string
          billing_product: string
          billing_unit?: string
          bundled_fields: string[]
          cross_store_reuse?: string
          customer_display?: string
          enabled?: boolean
          endpoint: string
          evidence?: string | null
          evidence_url?: string | null
          failure_cooldown_hours?: number
          failure_max_attempts?: number
          freshness_days?: number | null
          initial_charge_usd?: number | null
          label: string
          product_key: string
          quota_units?: number
          rate_status?: string
          rate_usd?: number | null
          repeat_allowance?: number | null
          repeat_charge_policy?: string
          repeat_charge_usd?: number | null
          repeat_consumes_quota?: string
          repeat_window_days?: number | null
          retention_days?: number | null
          retention_policy?: string
          unavailable_cooldown_hours?: number
          unavailable_max_attempts?: number
          update_cadence: string
          updated_at?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          account_ref?: string
          billing_product?: string
          billing_unit?: string
          bundled_fields?: string[]
          cross_store_reuse?: string
          customer_display?: string
          enabled?: boolean
          endpoint?: string
          evidence?: string | null
          evidence_url?: string | null
          failure_cooldown_hours?: number
          failure_max_attempts?: number
          freshness_days?: number | null
          initial_charge_usd?: number | null
          label?: string
          product_key?: string
          quota_units?: number
          rate_status?: string
          rate_usd?: number | null
          repeat_allowance?: number | null
          repeat_charge_policy?: string
          repeat_charge_usd?: number | null
          repeat_consumes_quota?: string
          repeat_window_days?: number | null
          retention_days?: number | null
          retention_policy?: string
          unavailable_cooldown_hours?: number
          unavailable_max_attempts?: number
          update_cadence?: string
          updated_at?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_product_catalog_account_ref_fkey"
            columns: ["account_ref"]
            isOneToOne: false
            referencedRelation: "provider_accounts"
            referencedColumns: ["account_ref"]
          },
        ]
      }
      provider_request_reservations: {
        Row: {
          actual_cost_usd: number | null
          attempt_id: string
          completed_at: string | null
          estimated_cost_usd: number
          expires_at: string
          failure_reason: string | null
          id: string
          provider: string
          request_fingerprint: string
          reserved_at: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actual_cost_usd?: number | null
          attempt_id?: string
          completed_at?: string | null
          estimated_cost_usd?: number
          expires_at: string
          failure_reason?: string | null
          id?: string
          provider: string
          request_fingerprint: string
          reserved_at?: string
          status?: string
          tenant_id: string
        }
        Update: {
          actual_cost_usd?: number | null
          attempt_id?: string
          completed_at?: string | null
          estimated_cost_usd?: number
          expires_at?: string
          failure_reason?: string | null
          id?: string
          provider?: string
          request_fingerprint?: string
          reserved_at?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_request_reservations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "provider_request_reservations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      provider_requests: {
        Row: {
          account_ref: string
          actual_cost_usd: number | null
          billing_product: string | null
          caller: string
          channel: string
          dedupe_key: string | null
          estimated_cost_usd: number | null
          expires_at: string | null
          free_refresh: boolean
          group_id: string | null
          http_status: number | null
          id: string
          initiated_by: string | null
          invocation_id: string | null
          joined_request_id: string | null
          priority: number
          product_key: string
          provider_event_id: number | null
          provider_headers: Json | null
          purpose: string | null
          quota_units: number
          reason: string
          refusal_reason: string | null
          reserved_at: string
          settled_at: string | null
          status: string
          store_id: string | null
          tenant_id: string | null
          tool_name: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          account_ref: string
          actual_cost_usd?: number | null
          billing_product?: string | null
          caller: string
          channel?: string
          dedupe_key?: string | null
          estimated_cost_usd?: number | null
          expires_at?: string | null
          free_refresh?: boolean
          group_id?: string | null
          http_status?: number | null
          id?: string
          initiated_by?: string | null
          invocation_id?: string | null
          joined_request_id?: string | null
          priority: number
          product_key: string
          provider_event_id?: number | null
          provider_headers?: Json | null
          purpose?: string | null
          quota_units?: number
          reason: string
          refusal_reason?: string | null
          reserved_at?: string
          settled_at?: string | null
          status: string
          store_id?: string | null
          tenant_id?: string | null
          tool_name?: string | null
          vin?: string | null
        }
        Update: {
          account_ref?: string
          actual_cost_usd?: number | null
          billing_product?: string | null
          caller?: string
          channel?: string
          dedupe_key?: string | null
          estimated_cost_usd?: number | null
          expires_at?: string | null
          free_refresh?: boolean
          group_id?: string | null
          http_status?: number | null
          id?: string
          initiated_by?: string | null
          invocation_id?: string | null
          joined_request_id?: string | null
          priority?: number
          product_key?: string
          provider_event_id?: number | null
          provider_headers?: Json | null
          purpose?: string | null
          quota_units?: number
          reason?: string
          refusal_reason?: string | null
          reserved_at?: string
          settled_at?: string | null
          status?: string
          store_id?: string | null
          tenant_id?: string | null
          tool_name?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "provider_requests_account_ref_fkey"
            columns: ["account_ref"]
            isOneToOne: false
            referencedRelation: "provider_accounts"
            referencedColumns: ["account_ref"]
          },
        ]
      }
      qr_codes: {
        Row: {
          code: string
          created_at: string
          document_id: string | null
          id: string
          is_active: boolean
          label: string | null
          surface: string | null
          target_url: string
          tenant_id: string
          updated_at: string
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          document_id?: string | null
          id?: string
          is_active?: boolean
          label?: string | null
          surface?: string | null
          target_url: string
          tenant_id: string
          updated_at?: string
          vehicle_id?: string | null
        }
        Update: {
          code?: string
          created_at?: string
          document_id?: string | null
          id?: string
          is_active?: boolean
          label?: string | null
          surface?: string | null
          target_url?: string
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "qr_codes_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "generated_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "qr_codes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "qr_codes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "qr_codes_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      qr_scan_events: {
        Row: {
          city: string | null
          code: string
          country: string | null
          id: string
          ip_hash: string | null
          qr_code_id: string | null
          referrer: string | null
          region: string | null
          scanned_at: string
          tenant_id: string | null
          user_agent: string | null
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          code: string
          country?: string | null
          id?: string
          ip_hash?: string | null
          qr_code_id?: string | null
          referrer?: string | null
          region?: string | null
          scanned_at?: string
          tenant_id?: string | null
          user_agent?: string | null
          vehicle_id?: string | null
        }
        Update: {
          city?: string | null
          code?: string
          country?: string | null
          id?: string
          ip_hash?: string | null
          qr_code_id?: string | null
          referrer?: string | null
          region?: string | null
          scanned_at?: string
          tenant_id?: string | null
          user_agent?: string | null
          vehicle_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "qr_scan_events_qr_code_id_fkey"
            columns: ["qr_code_id"]
            isOneToOne: false
            referencedRelation: "qr_codes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "qr_scan_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "qr_scan_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "qr_scan_events_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      recall_service_tasks: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by: string | null
          documents: NonNullable<Json>
          employee_name: string | null
          id: string
          notes: string | null
          open_recall_count: number
          outcome: string | null
          recall_payload: Json | null
          recall_signature: string | null
          ro_number: string | null
          service_date: string | null
          status: string
          tenant_id: string
          updated_at: string
          vehicle_listing_id: string
          vin: string
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          documents?: NonNullable<Json>
          employee_name?: string | null
          id?: string
          notes?: string | null
          open_recall_count?: number
          outcome?: string | null
          recall_payload?: Json | null
          recall_signature?: string | null
          ro_number?: string | null
          service_date?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
          vehicle_listing_id: string
          vin: string
          ymm?: string | null
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          documents?: NonNullable<Json>
          employee_name?: string | null
          id?: string
          notes?: string | null
          open_recall_count?: number
          outcome?: string | null
          recall_payload?: Json | null
          recall_signature?: string | null
          ro_number?: string | null
          service_date?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
          vehicle_listing_id?: string
          vin?: string
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recall_service_tasks_vehicle_listing_id_fkey"
            columns: ["vehicle_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      recon_estimate_lines: {
        Row: {
          approval_status: string
          approved_amount: number | null
          category: string | null
          completed_at: string | null
          completed_by: string | null
          completion_notes: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decided_role: string | null
          decision_channel: string | null
          decline_reason: string | null
          description: string
          estimate_id: string
          id: string
          labor_cost: number
          line_total: number
          parts_cost: number
          photos: NonNullable<Json>
          severity: string | null
          sublet_cost: number
          tenant_id: string
          vendor: string | null
        }
        ComputedFields: never
        Insert: {
          approval_status?: string
          approved_amount?: number | null
          category?: string | null
          completed_at?: string | null
          completed_by?: string | null
          completion_notes?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decided_role?: string | null
          decision_channel?: string | null
          decline_reason?: string | null
          description: string
          estimate_id: string
          id?: string
          labor_cost?: number
          line_total?: number
          parts_cost?: number
          photos?: NonNullable<Json>
          severity?: string | null
          sublet_cost?: number
          tenant_id: string
          vendor?: string | null
        }
        Update: {
          approval_status?: string
          approved_amount?: number | null
          category?: string | null
          completed_at?: string | null
          completed_by?: string | null
          completion_notes?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decided_role?: string | null
          decision_channel?: string | null
          decline_reason?: string | null
          description?: string
          estimate_id?: string
          id?: string
          labor_cost?: number
          line_total?: number
          parts_cost?: number
          photos?: NonNullable<Json>
          severity?: string | null
          sublet_cost?: number
          tenant_id?: string
          vendor?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recon_estimate_lines_estimate_id_fkey"
            columns: ["estimate_id"]
            isOneToOne: false
            referencedRelation: "recon_estimates"
            referencedColumns: ["id"]
          },
        ]
      }
      recon_estimate_messages: {
        Row: {
          author_id: string | null
          author_name: string | null
          author_role: string | null
          body: string
          created_at: string
          estimate_id: string
          id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          author_name?: string | null
          author_role?: string | null
          body: string
          created_at?: string
          estimate_id: string
          id?: string
          tenant_id: string
        }
        Update: {
          author_id?: string | null
          author_name?: string | null
          author_role?: string | null
          body?: string
          created_at?: string
          estimate_id?: string
          id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recon_estimate_messages_estimate_id_fkey"
            columns: ["estimate_id"]
            isOneToOne: false
            referencedRelation: "recon_estimates"
            referencedColumns: ["id"]
          },
        ]
      }
      recon_estimates: {
        Row: {
          approval_token: string
          approved_total: number
          created_at: string
          id: string
          notes: string | null
          origin: string
          sent_to_service_at: string | null
          status: string
          store_id: string | null
          submitted_by: string | null
          submitted_role: string | null
          subtotal: number
          tenant_id: string
          updated_at: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_listing_id: string | null
          vin: string
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          approval_token: string
          approved_total?: number
          created_at?: string
          id?: string
          notes?: string | null
          origin?: string
          sent_to_service_at?: string | null
          status?: string
          store_id?: string | null
          submitted_by?: string | null
          submitted_role?: string | null
          subtotal?: number
          tenant_id: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin: string
          ymm?: string | null
        }
        Update: {
          approval_token?: string
          approved_total?: number
          created_at?: string
          id?: string
          notes?: string | null
          origin?: string
          sent_to_service_at?: string | null
          status?: string
          store_id?: string | null
          submitted_by?: string | null
          submitted_role?: string | null
          subtotal?: number
          tenant_id?: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin?: string
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recon_estimates_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      repair_item_status_history: {
        Row: {
          changed_at: string
          evidence_ref: string | null
          from_status: string | null
          id: string
          repair_item_id: string
          source_version: number
          tenant_id: string
          to_status: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          evidence_ref?: string | null
          from_status?: string | null
          id?: string
          repair_item_id: string
          source_version: number
          tenant_id: string
          to_status: string
        }
        Update: {
          changed_at?: string
          evidence_ref?: string | null
          from_status?: string | null
          id?: string
          repair_item_id?: string
          source_version?: number
          tenant_id?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "repair_item_status_history_repair_item_id_fkey"
            columns: ["repair_item_id"]
            isOneToOne: false
            referencedRelation: "repair_items"
            referencedColumns: ["id"]
          },
        ]
      }
      repair_items: {
        Row: {
          created_at: string
          finding_ref: string | null
          id: string
          instance_id: string | null
          item: string | null
          service_visit_id: string | null
          severity: string | null
          source_app: string
          source_record_id: string
          source_version: number
          status: string
          tenant_id: string
          updated_at: string
          verified_by: string | null
          verified_evidence_ref: string | null
          vin: string | null
          visibility: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          finding_ref?: string | null
          id?: string
          instance_id?: string | null
          item?: string | null
          service_visit_id?: string | null
          severity?: string | null
          source_app: string
          source_record_id: string
          source_version: number
          status: string
          tenant_id: string
          updated_at?: string
          verified_by?: string | null
          verified_evidence_ref?: string | null
          vin?: string | null
          visibility?: string
        }
        Update: {
          created_at?: string
          finding_ref?: string | null
          id?: string
          instance_id?: string | null
          item?: string | null
          service_visit_id?: string | null
          severity?: string | null
          source_app?: string
          source_record_id?: string
          source_version?: number
          status?: string
          tenant_id?: string
          updated_at?: string
          verified_by?: string | null
          verified_evidence_ref?: string | null
          vin?: string | null
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "repair_items_instance_restrict_fkey"
            columns: ["instance_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "repair_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "repair_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "repair_items_vin_fkey"
            columns: ["vin"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["vin"]
          },
          {
            foreignKeyName: "repair_items_visit_fkey"
            columns: ["service_visit_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "service_visits"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      safety_inspection_item_failures: {
        Row: {
          assignee: string | null
          created_at: string
          explanation: string
          id: string
          inspection_id: string
          item_id: string
          photos: NonNullable<Json>
          reinspected_at: string | null
          reinspected_by: string | null
          repair_approval: string
          repair_approval_at: string | null
          repair_approval_by: string | null
          repair_state: string
          ro_number: string | null
          tenant_id: string
          updated_at: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          assignee?: string | null
          created_at?: string
          explanation: string
          id?: string
          inspection_id: string
          item_id: string
          photos?: NonNullable<Json>
          reinspected_at?: string | null
          reinspected_by?: string | null
          repair_approval?: string
          repair_approval_at?: string | null
          repair_approval_by?: string | null
          repair_state?: string
          ro_number?: string | null
          tenant_id: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
        }
        Update: {
          assignee?: string | null
          created_at?: string
          explanation?: string
          id?: string
          inspection_id?: string
          item_id?: string
          photos?: NonNullable<Json>
          reinspected_at?: string | null
          reinspected_by?: string | null
          repair_approval?: string
          repair_approval_at?: string | null
          repair_approval_by?: string | null
          repair_state?: string
          ro_number?: string | null
          tenant_id?: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "safety_inspection_item_failures_inspection_id_fkey"
            columns: ["inspection_id"]
            isOneToOne: false
            referencedRelation: "safety_inspections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspection_item_failures_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspection_item_failures_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspection_item_failures_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      safety_inspection_repair_approval_history: {
        Row: {
          approval: string
          changed_at: string
          changed_by: string | null
          failure_id: string
          id: string
          inspection_id: string | null
          previous_approval: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          approval: string
          changed_at?: string
          changed_by?: string | null
          failure_id: string
          id?: string
          inspection_id?: string | null
          previous_approval?: string | null
          tenant_id: string
        }
        Update: {
          approval?: string
          changed_at?: string
          changed_by?: string | null
          failure_id?: string
          id?: string
          inspection_id?: string | null
          previous_approval?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "safety_inspection_repair_approval_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspection_repair_approval_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      safety_inspection_revisions: {
        Row: {
          captured_at: string
          checklist: Json | null
          failure_notes: string | null
          form_type: string | null
          id: string
          inspection_id: string
          inspector_name: string | null
          inspector_role: string | null
          licensee_certified_at: string | null
          licensee_name: string | null
          result: string | null
          result_initial: string | null
          status: string | null
          tenant_id: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          captured_at?: string
          checklist?: Json | null
          failure_notes?: string | null
          form_type?: string | null
          id?: string
          inspection_id: string
          inspector_name?: string | null
          inspector_role?: string | null
          licensee_certified_at?: string | null
          licensee_name?: string | null
          result?: string | null
          result_initial?: string | null
          status?: string | null
          tenant_id: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
        }
        Update: {
          captured_at?: string
          checklist?: Json | null
          failure_notes?: string | null
          form_type?: string | null
          id?: string
          inspection_id?: string
          inspector_name?: string | null
          inspector_role?: string | null
          licensee_certified_at?: string | null
          licensee_name?: string | null
          result?: string | null
          result_initial?: string | null
          status?: string | null
          tenant_id?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "safety_inspection_revisions_inspection_id_fkey"
            columns: ["inspection_id"]
            isOneToOne: false
            referencedRelation: "safety_inspections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspection_revisions_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      safety_inspections: {
        Row: {
          assigned_to: string | null
          buyer_name: string | null
          buyer_signature_data: string | null
          buyer_signed_at: string | null
          checklist: NonNullable<Json>
          content_hash: string | null
          created_at: string
          created_by: string | null
          customer_ip: string | null
          doc_version: number
          documents: NonNullable<Json>
          esign_consent: Json | null
          failure_notes: string | null
          form_type: string
          id: string
          inspection_state: string
          inspector_name: string | null
          inspector_role: string | null
          licensee_certified_at: string | null
          licensee_certified_by: string | null
          licensee_name: string | null
          licensee_signature_data: string | null
          notes: string | null
          result: string | null
          result_initial: string | null
          signature_data: string | null
          signature_type: string | null
          signed_at: string | null
          started_at: string | null
          status: string
          stock_number: string | null
          submitted_via: string
          superseded_by: string | null
          tenant_id: string
          updated_at: string
          user_agent: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_listing_id: string | null
          vin: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          buyer_name?: string | null
          buyer_signature_data?: string | null
          buyer_signed_at?: string | null
          checklist?: NonNullable<Json>
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          customer_ip?: string | null
          doc_version?: number
          documents?: NonNullable<Json>
          esign_consent?: Json | null
          failure_notes?: string | null
          form_type?: string
          id?: string
          inspection_state?: string
          inspector_name?: string | null
          inspector_role?: string | null
          licensee_certified_at?: string | null
          licensee_certified_by?: string | null
          licensee_name?: string | null
          licensee_signature_data?: string | null
          notes?: string | null
          result?: string | null
          result_initial?: string | null
          signature_data?: string | null
          signature_type?: string | null
          signed_at?: string | null
          started_at?: string | null
          status?: string
          stock_number?: string | null
          submitted_via?: string
          superseded_by?: string | null
          tenant_id: string
          updated_at?: string
          user_agent?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
          ymm?: string | null
        }
        Update: {
          assigned_to?: string | null
          buyer_name?: string | null
          buyer_signature_data?: string | null
          buyer_signed_at?: string | null
          checklist?: NonNullable<Json>
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          customer_ip?: string | null
          doc_version?: number
          documents?: NonNullable<Json>
          esign_consent?: Json | null
          failure_notes?: string | null
          form_type?: string
          id?: string
          inspection_state?: string
          inspector_name?: string | null
          inspector_role?: string | null
          licensee_certified_at?: string | null
          licensee_certified_by?: string | null
          licensee_name?: string | null
          licensee_signature_data?: string | null
          notes?: string | null
          result?: string | null
          result_initial?: string | null
          signature_data?: string | null
          signature_type?: string | null
          signed_at?: string | null
          started_at?: string | null
          status?: string
          stock_number?: string | null
          submitted_via?: string
          superseded_by?: string | null
          tenant_id?: string
          updated_at?: string
          user_agent?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "safety_inspections_superseded_by_fkey"
            columns: ["superseded_by"]
            isOneToOne: false
            referencedRelation: "safety_inspections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspections_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "safety_inspections_vehicle_listing_id_fkey"
            columns: ["vehicle_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduler_config: {
        Row: {
          functions_base_url: string
          gateway_key: string
          id: number
          invocation_secret: string
          rotated_at: string
        }
        ComputedFields: never
        Insert: {
          functions_base_url: string
          gateway_key: string
          id?: number
          invocation_secret?: string
          rotated_at?: string
        }
        Update: {
          functions_base_url?: string
          gateway_key?: string
          id?: number
          invocation_secret?: string
          rotated_at?: string
        }
        Relationships: []
      }
      service_locks: {
        Row: {
          acquired_at: string
          expires_at: string
          holder: string | null
          lock_key: string
        }
        ComputedFields: never
        Insert: {
          acquired_at?: string
          expires_at: string
          holder?: string | null
          lock_key: string
        }
        Update: {
          acquired_at?: string
          expires_at?: string
          holder?: string | null
          lock_key?: string
        }
        Relationships: []
      }
      service_messages: {
        Row: {
          attachments: NonNullable<Json>
          author: string | null
          author_name: string | null
          body: string
          created_at: string
          id: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          attachments?: NonNullable<Json>
          author?: string | null
          author_name?: string | null
          body: string
          created_at?: string
          id?: string
          tenant_id: string
          vin: string
        }
        Update: {
          attachments?: NonNullable<Json>
          author?: string | null
          author_name?: string | null
          body?: string
          created_at?: string
          id?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      service_request_lines: {
        Row: {
          amount: number
          approved: boolean | null
          created_at: string
          decided_at: string | null
          id: string
          item: string
          line_type: string
          qty: number | null
          rate: number | null
          request_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          approved?: boolean | null
          created_at?: string
          decided_at?: string | null
          id?: string
          item: string
          line_type?: string
          qty?: number | null
          rate?: number | null
          request_id: string
          tenant_id: string
        }
        Update: {
          amount?: number
          approved?: boolean | null
          created_at?: string
          decided_at?: string | null
          id?: string
          item?: string
          line_type?: string
          qty?: number | null
          rate?: number | null
          request_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_request_lines_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "service_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_request_lines_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_request_lines_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      service_requests: {
        Row: {
          clarification_response: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decided_by_name: string | null
          delivery_impact: string | null
          est_labor: number | null
          est_parts: number | null
          est_total: number | null
          id: string
          inspection_item_id: string | null
          is_safety: boolean
          manager_note: string | null
          message: string | null
          photos: NonNullable<Json>
          reason: string | null
          recommended_repair: string | null
          requested_by: string | null
          requested_by_name: string | null
          ro_number: string | null
          spend_limit: number | null
          status: string
          sublet_cost: number | null
          tenant_id: string
          updated_at: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_listing_id: string | null
          vin: string
          work_requested: string
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          clarification_response?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decided_by_name?: string | null
          delivery_impact?: string | null
          est_labor?: number | null
          est_parts?: number | null
          est_total?: number | null
          id?: string
          inspection_item_id?: string | null
          is_safety?: boolean
          manager_note?: string | null
          message?: string | null
          photos?: NonNullable<Json>
          reason?: string | null
          recommended_repair?: string | null
          requested_by?: string | null
          requested_by_name?: string | null
          ro_number?: string | null
          spend_limit?: number | null
          status?: string
          sublet_cost?: number | null
          tenant_id: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin: string
          work_requested: string
          ymm?: string | null
        }
        Update: {
          clarification_response?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decided_by_name?: string | null
          delivery_impact?: string | null
          est_labor?: number | null
          est_parts?: number | null
          est_total?: number | null
          id?: string
          inspection_item_id?: string | null
          is_safety?: boolean
          manager_note?: string | null
          message?: string | null
          photos?: NonNullable<Json>
          reason?: string | null
          recommended_repair?: string | null
          requested_by?: string | null
          requested_by_name?: string | null
          ro_number?: string | null
          spend_limit?: number | null
          status?: string
          sublet_cost?: number | null
          tenant_id?: string
          updated_at?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vehicle_listing_id?: string | null
          vin?: string
          work_requested?: string
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "service_requests_inspection_item_id_fkey"
            columns: ["inspection_item_id"]
            isOneToOne: false
            referencedRelation: "safety_inspection_item_failures"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_requests_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      service_visits: {
        Row: {
          closed_at: string | null
          created_at: string
          id: string
          instance_id: string | null
          intake_verification: string
          odometer_unit: string | null
          odometer_value: number | null
          opened_at: string | null
          ro_number: string | null
          source_app: string
          source_record_id: string
          status: string
          store_id: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          created_at?: string
          id?: string
          instance_id?: string | null
          intake_verification: string
          odometer_unit?: string | null
          odometer_value?: number | null
          opened_at?: string | null
          ro_number?: string | null
          source_app: string
          source_record_id: string
          status?: string
          store_id?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          closed_at?: string | null
          created_at?: string
          id?: string
          instance_id?: string | null
          intake_verification?: string
          odometer_unit?: string | null
          odometer_value?: number | null
          opened_at?: string | null
          ro_number?: string | null
          source_app?: string
          source_record_id?: string
          status?: string
          store_id?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_visits_instance_id_tenant_id_fkey"
            columns: ["instance_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "service_visits_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_visits_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_visits_vin_fkey"
            columns: ["vin"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["vin"]
          },
        ]
      }
      signature_evidence: {
        Row: {
          consent_text: string | null
          created_at: string
          device_label: string | null
          document_keys: string[]
          id: string
          ip_address: string | null
          metadata: NonNullable<Json>
          role: string
          server_ip: string | null
          server_ip_source: string | null
          signature_image_url: string | null
          signed_at: string | null
          signer_email: string | null
          signer_name: string | null
          stock: string | null
          tenant_id: string
          user_agent: string | null
          vehicle_id: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          consent_text?: string | null
          created_at?: string
          device_label?: string | null
          document_keys?: string[]
          id?: string
          ip_address?: string | null
          metadata?: NonNullable<Json>
          role: string
          server_ip?: string | null
          server_ip_source?: string | null
          signature_image_url?: string | null
          signed_at?: string | null
          signer_email?: string | null
          signer_name?: string | null
          stock?: string | null
          tenant_id: string
          user_agent?: string | null
          vehicle_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
        }
        Update: {
          consent_text?: string | null
          created_at?: string
          device_label?: string | null
          document_keys?: string[]
          id?: string
          ip_address?: string | null
          metadata?: NonNullable<Json>
          role?: string
          server_ip?: string | null
          server_ip_source?: string | null
          signature_image_url?: string | null
          signed_at?: string | null
          signer_email?: string | null
          signer_name?: string | null
          stock?: string | null
          tenant_id?: string
          user_agent?: string | null
          vehicle_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "signature_evidence_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      signed_document_archive: {
        Row: {
          byte_size: number | null
          content_hash: string
          created_at: string
          created_by: string | null
          doc_type: string
          entity_id: string
          id: string
          mime_type: string
          retained_until: string | null
          storage_bucket: string
          storage_path: string
          tenant_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          byte_size?: number | null
          content_hash: string
          created_at?: string
          created_by?: string | null
          doc_type: string
          entity_id: string
          id?: string
          mime_type?: string
          retained_until?: string | null
          storage_bucket?: string
          storage_path: string
          tenant_id?: string | null
          vin?: string | null
        }
        Update: {
          byte_size?: number | null
          content_hash?: string
          created_at?: string
          created_by?: string | null
          doc_type?: string
          entity_id?: string
          id?: string
          mime_type?: string
          retained_until?: string | null
          storage_bucket?: string
          storage_path?: string
          tenant_id?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "signed_document_archive_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "signed_document_archive_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      site_link_preview_history: {
        Row: {
          actor_user_id: string | null
          created_at: string
          id: string
          next: NonNullable<Json>
          previous: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          created_at?: string
          id?: string
          next: NonNullable<Json>
          previous: NonNullable<Json>
        }
        Update: {
          actor_user_id?: string | null
          created_at?: string
          id?: string
          next?: NonNullable<Json>
          previous?: NonNullable<Json>
        }
        Relationships: []
      }
      site_link_previews: {
        Row: {
          anchor_at: string | null
          cadence: string
          mode: string
          revision: number
          rotation_ids: string[]
          singleton: boolean
          start_id: string
          timezone: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          anchor_at?: string | null
          cadence?: string
          mode?: string
          revision?: number
          rotation_ids?: string[]
          singleton?: boolean
          start_id?: string
          timezone?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          anchor_at?: string | null
          cadence?: string
          mode?: string
          revision?: number
          rotation_ids?: string[]
          singleton?: boolean
          start_id?: string
          timezone?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      source_authority_rules: {
        Row: {
          auto_replace_override: boolean
          conflict_behavior: string
          created_at: string
          field_key: string
          id: string
          override_expires_days: number | null
          primary_source: string
          secondary_source: string | null
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          auto_replace_override?: boolean
          conflict_behavior?: string
          created_at?: string
          field_key: string
          id?: string
          override_expires_days?: number | null
          primary_source: string
          secondary_source?: string | null
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          auto_replace_override?: boolean
          conflict_behavior?: string
          created_at?: string
          field_key?: string
          id?: string
          override_expires_days?: number | null
          primary_source?: string
          secondary_source?: string | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      stale_document_flags: {
        Row: {
          changed_field: string | null
          created_at: string
          generated_document_id: string | null
          id: string
          new_value: Json | null
          old_value: Json | null
          reason: string
          reviewed_at: string | null
          reviewed_by: string | null
          severity: string
          status: string
          tenant_id: string
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          changed_field?: string | null
          created_at?: string
          generated_document_id?: string | null
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          reason: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          severity?: string
          status?: string
          tenant_id: string
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          changed_field?: string | null
          created_at?: string
          generated_document_id?: string | null
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          reason?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          severity?: string
          status?: string
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stale_document_flags_generated_document_id_fkey"
            columns: ["generated_document_id"]
            isOneToOne: false
            referencedRelation: "generated_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stale_document_flags_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stale_document_flags_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      standard_prep_templates: {
        Row: {
          active: boolean
          condition: string
          created_at: string
          department: string
          id: string
          items: NonNullable<Json>
          name: string
          tenant_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          condition?: string
          created_at?: string
          department?: string
          id?: string
          items?: NonNullable<Json>
          name: string
          tenant_id?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          condition?: string
          created_at?: string
          department?: string
          id?: string
          items?: NonNullable<Json>
          name?: string
          tenant_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      sticker_template_categories: {
        Row: {
          created_at: string
          id: string
          key: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          key: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          key?: string
          name?: string
        }
        Relationships: []
      }
      sticker_template_versions: {
        Row: {
          changelog: string | null
          config: NonNullable<Json>
          id: string
          published_at: string
          template_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          changelog?: string | null
          config?: NonNullable<Json>
          id?: string
          published_at?: string
          template_id: string
          version: number
        }
        Update: {
          changelog?: string | null
          config?: NonNullable<Json>
          id?: string
          published_at?: string
          template_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "sticker_template_versions_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "sticker_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      sticker_templates: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          current_version: number
          deleted_at: string | null
          id: string
          is_active: boolean
          is_featured: boolean
          name: string
          preview_url: string | null
          size: string
          style_tags: string[]
          template_key: string
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          created_at?: string
          current_version?: number
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          is_featured?: boolean
          name: string
          preview_url?: string | null
          size: string
          style_tags?: string[]
          template_key: string
          type: string
          updated_at?: string
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          current_version?: number
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          is_featured?: boolean
          name?: string
          preview_url?: string | null
          size?: string
          style_tags?: string[]
          template_key?: string
          type?: string
          updated_at?: string
        }
        Relationships: []
      }
      store_enrichment_policies: {
        Row: {
          account_ref: string
          allowed_products: string[]
          backfill_limit: number
          budget_blocked: boolean
          condition_priority: string
          credential_ref: string | null
          daily_request_limit: number
          enrich_shared_inventory: boolean
          freshness_hours: number | null
          hard_stop_pct: number
          manual_refresh_allowed: boolean
          mc_rooftop_id: string | null
          mc_rooftop_verified_at: string | null
          mc_rooftop_verified_by: string | null
          mode: string
          monthly_request_cap: number
          monthly_usd_cap: number | null
          per_run_limit: number
          refresh_cadence_hours: number | null
          required_fields: string[]
          store_id: string
          updated_at: string
          updated_by: string | null
          warn_pct: number
        }
        ComputedFields: never
        Insert: {
          account_ref?: string
          allowed_products?: string[]
          backfill_limit?: number
          budget_blocked?: boolean
          condition_priority?: string
          credential_ref?: string | null
          daily_request_limit?: number
          enrich_shared_inventory?: boolean
          freshness_hours?: number | null
          hard_stop_pct?: number
          manual_refresh_allowed?: boolean
          mc_rooftop_id?: string | null
          mc_rooftop_verified_at?: string | null
          mc_rooftop_verified_by?: string | null
          mode?: string
          monthly_request_cap?: number
          monthly_usd_cap?: number | null
          per_run_limit?: number
          refresh_cadence_hours?: number | null
          required_fields?: string[]
          store_id: string
          updated_at?: string
          updated_by?: string | null
          warn_pct?: number
        }
        Update: {
          account_ref?: string
          allowed_products?: string[]
          backfill_limit?: number
          budget_blocked?: boolean
          condition_priority?: string
          credential_ref?: string | null
          daily_request_limit?: number
          enrich_shared_inventory?: boolean
          freshness_hours?: number | null
          hard_stop_pct?: number
          manual_refresh_allowed?: boolean
          mc_rooftop_id?: string | null
          mc_rooftop_verified_at?: string | null
          mc_rooftop_verified_by?: string | null
          mode?: string
          monthly_request_cap?: number
          monthly_usd_cap?: number | null
          per_run_limit?: number
          refresh_cadence_hours?: number | null
          required_fields?: string[]
          store_id?: string
          updated_at?: string
          updated_by?: string | null
          warn_pct?: number
        }
        Relationships: [
          {
            foreignKeyName: "store_enrichment_policies_account_ref_fkey"
            columns: ["account_ref"]
            isOneToOne: false
            referencedRelation: "provider_accounts"
            referencedColumns: ["account_ref"]
          },
          {
            foreignKeyName: "store_enrichment_policies_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: true
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_enrichment_requests: {
        Row: {
          created_at: string
          deny_reason: string | null
          finished_at: string | null
          id: string
          inventory_id: string
          product: string
          reason: string
          requested_by: string | null
          status: string
          store_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deny_reason?: string | null
          finished_at?: string | null
          id?: string
          inventory_id: string
          product: string
          reason: string
          requested_by?: string | null
          status?: string
          store_id: string
          vin: string
        }
        Update: {
          created_at?: string
          deny_reason?: string | null
          finished_at?: string | null
          id?: string
          inventory_id?: string
          product?: string
          reason?: string
          requested_by?: string | null
          status?: string
          store_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_enrichment_requests_inventory_id_fkey"
            columns: ["inventory_id"]
            isOneToOne: false
            referencedRelation: "store_inventory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_enrichment_requests_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_inventory: {
        Row: {
          body: string | null
          certified: boolean
          condition: string
          created_at: string
          description: string | null
          drivetrain: string | null
          engine: string | null
          enriched_at: string | null
          enrichment: NonNullable<Json>
          enrichment_status: string
          equipment: NonNullable<Json>
          exterior_color: string | null
          feed_price: number | null
          feed_price_observed_at: string | null
          feed_price_status: string
          first_seen_at: string
          fuel: string | null
          group_id: string
          id: string
          interior_color: string | null
          inventory_date: string | null
          last_seen_at: string
          last_snapshot_id: string | null
          listing_id: string | null
          make: string | null
          mileage: number | null
          missing_snapshots: number
          model: string | null
          msrp: number | null
          photo_count: number
          photos: NonNullable<Json>
          photos_modified_at: string | null
          presence: string
          retire_reason: string | null
          retired_at: string | null
          retired_by: string | null
          series_detail: string | null
          source_dealer_id: string
          source_provider: string
          stock_number: string | null
          store_id: string
          transmission: string | null
          trim: string | null
          updated_at: string
          vin: string
          year: number | null
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          certified?: boolean
          condition: string
          created_at?: string
          description?: string | null
          drivetrain?: string | null
          engine?: string | null
          enriched_at?: string | null
          enrichment?: NonNullable<Json>
          enrichment_status?: string
          equipment?: NonNullable<Json>
          exterior_color?: string | null
          feed_price?: number | null
          feed_price_observed_at?: string | null
          feed_price_status: string
          first_seen_at?: string
          fuel?: string | null
          group_id: string
          id?: string
          interior_color?: string | null
          inventory_date?: string | null
          last_seen_at?: string
          last_snapshot_id?: string | null
          listing_id?: string | null
          make?: string | null
          mileage?: number | null
          missing_snapshots?: number
          model?: string | null
          msrp?: number | null
          photo_count?: number
          photos?: NonNullable<Json>
          photos_modified_at?: string | null
          presence?: string
          retire_reason?: string | null
          retired_at?: string | null
          retired_by?: string | null
          series_detail?: string | null
          source_dealer_id: string
          source_provider?: string
          stock_number?: string | null
          store_id: string
          transmission?: string | null
          trim?: string | null
          updated_at?: string
          vin: string
          year?: number | null
        }
        Update: {
          body?: string | null
          certified?: boolean
          condition?: string
          created_at?: string
          description?: string | null
          drivetrain?: string | null
          engine?: string | null
          enriched_at?: string | null
          enrichment?: NonNullable<Json>
          enrichment_status?: string
          equipment?: NonNullable<Json>
          exterior_color?: string | null
          feed_price?: number | null
          feed_price_observed_at?: string | null
          feed_price_status?: string
          first_seen_at?: string
          fuel?: string | null
          group_id?: string
          id?: string
          interior_color?: string | null
          inventory_date?: string | null
          last_seen_at?: string
          last_snapshot_id?: string | null
          listing_id?: string | null
          make?: string | null
          mileage?: number | null
          missing_snapshots?: number
          model?: string | null
          msrp?: number | null
          photo_count?: number
          photos?: NonNullable<Json>
          photos_modified_at?: string | null
          presence?: string
          retire_reason?: string | null
          retired_at?: string | null
          retired_by?: string | null
          series_detail?: string | null
          source_dealer_id?: string
          source_provider?: string
          stock_number?: string | null
          store_id?: string
          transmission?: string | null
          trim?: string | null
          updated_at?: string
          vin?: string
          year?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "store_inventory_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "dealer_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_inventory_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_inventory_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_provider_usage: {
        Row: {
          actual_cost_usd: number | null
          at: string
          caller: string
          cost_basis: string
          deny_reason: string | null
          estimated_cost_usd: number | null
          group_id: string | null
          id: number
          outcome: string
          product: string
          provider: string
          reason: string
          store_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          actual_cost_usd?: number | null
          at?: string
          caller: string
          cost_basis?: string
          deny_reason?: string | null
          estimated_cost_usd?: number | null
          group_id?: string | null
          id?: number
          outcome: string
          product: string
          provider?: string
          reason: string
          store_id?: string | null
          vin?: string | null
        }
        Update: {
          actual_cost_usd?: number | null
          at?: string
          caller?: string
          cost_basis?: string
          deny_reason?: string | null
          estimated_cost_usd?: number | null
          group_id?: string | null
          id?: number
          outcome?: string
          product?: string
          provider?: string
          reason?: string
          store_id?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "store_provider_usage_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "dealer_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_provider_usage_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_incentive_settings: {
        Row: {
          created_at: string
          dealer_zip_override: string | null
          id: string
          incentive_zip_mode: string
          incentives_disclaimer: string
          incentives_enabled: boolean
          show_on_sticker: boolean
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dealer_zip_override?: string | null
          id?: string
          incentive_zip_mode?: string
          incentives_disclaimer?: string
          incentives_enabled?: boolean
          show_on_sticker?: boolean
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          dealer_zip_override?: string | null
          id?: string
          incentive_zip_mode?: string
          incentives_disclaimer?: string
          incentives_enabled?: boolean
          show_on_sticker?: boolean
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_incentive_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_incentive_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_members: {
        Row: {
          accepted_at: string | null
          autospy_authority_generation: string
          id: string
          invited_at: string
          invited_by: string | null
          invited_email: string | null
          role: string
          tenant_id: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          autospy_authority_generation?: string
          id?: string
          invited_at?: string
          invited_by?: string | null
          invited_email?: string | null
          role?: string
          tenant_id: string
          user_id?: string | null
        }
        Update: {
          accepted_at?: string | null
          autospy_authority_generation?: string
          id?: string
          invited_at?: string
          invited_by?: string | null
          invited_email?: string | null
          role?: string
          tenant_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenant_members_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_members_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants: {
        Row: {
          autocheck_dealer_id: string | null
          autocurb_profile: Json | null
          autocurb_synced_at: string | null
          autocurb_tenant_id: string | null
          billing_email: string | null
          carfax_dealer_id: string | null
          created_at: string
          domain: string | null
          id: string
          is_active: boolean
          name: string
          primary_email: string | null
          slug: string
          source: string
          stripe_customer_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          autocheck_dealer_id?: string | null
          autocurb_profile?: Json | null
          autocurb_synced_at?: string | null
          autocurb_tenant_id?: string | null
          billing_email?: string | null
          carfax_dealer_id?: string | null
          created_at?: string
          domain?: string | null
          id?: string
          is_active?: boolean
          name: string
          primary_email?: string | null
          slug: string
          source?: string
          stripe_customer_id?: string | null
          updated_at?: string
        }
        Update: {
          autocheck_dealer_id?: string | null
          autocurb_profile?: Json | null
          autocurb_synced_at?: string | null
          autocurb_tenant_id?: string | null
          billing_email?: string | null
          carfax_dealer_id?: string | null
          created_at?: string
          domain?: string | null
          id?: string
          is_active?: boolean
          name?: string
          primary_email?: string | null
          slug?: string
          source?: string
          stripe_customer_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      title_report_pulls: {
        Row: {
          action: string
          charged: boolean
          created_at: string
          id: string
          pulled_by: string | null
          tenant_id: string
          unit_cost: number
          vin: string
        }
        ComputedFields: never
        Insert: {
          action: string
          charged?: boolean
          created_at?: string
          id?: string
          pulled_by?: string | null
          tenant_id: string
          unit_cost?: number
          vin: string
        }
        Update: {
          action?: string
          charged?: boolean
          created_at?: string
          id?: string
          pulled_by?: string | null
          tenant_id?: string
          unit_cost?: number
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "title_report_pulls_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "title_report_pulls_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      trade_in_records: {
        Row: {
          customer_name: string
          deal_vin: string
          deal_ymm: string
          id: string
          notes: string
          received_at: string
          status: string
          store_id: string | null
          tenant_id: string | null
          trade_mileage: number
          trade_value: number
          trade_vin: string
          trade_ymm: string
          updated_at: string
          vehicle_file_id: string | null
        }
        ComputedFields: never
        Insert: {
          customer_name?: string
          deal_vin?: string
          deal_ymm?: string
          id?: string
          notes?: string
          received_at?: string
          status?: string
          store_id?: string | null
          tenant_id?: string | null
          trade_mileage?: number
          trade_value?: number
          trade_vin: string
          trade_ymm?: string
          updated_at?: string
          vehicle_file_id?: string | null
        }
        Update: {
          customer_name?: string
          deal_vin?: string
          deal_ymm?: string
          id?: string
          notes?: string
          received_at?: string
          status?: string
          store_id?: string | null
          tenant_id?: string | null
          trade_mileage?: number
          trade_value?: number
          trade_vin?: string
          trade_ymm?: string
          updated_at?: string
          vehicle_file_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trade_in_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trade_in_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      used_vehicle_inspection_photos: {
        Row: {
          caption: string | null
          category: string | null
          created_at: string
          id: string
          inspection_id: string
          photo_url: string
          show_on_passport: boolean
          stock: string | null
          tenant_id: string | null
          vehicle_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          category?: string | null
          created_at?: string
          id?: string
          inspection_id: string
          photo_url: string
          show_on_passport?: boolean
          stock?: string | null
          tenant_id?: string | null
          vehicle_id?: string | null
          vin?: string | null
        }
        Update: {
          caption?: string | null
          category?: string | null
          created_at?: string
          id?: string
          inspection_id?: string
          photo_url?: string
          show_on_passport?: boolean
          stock?: string | null
          tenant_id?: string | null
          vehicle_id?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "used_vehicle_inspection_photos_inspection_id_fkey"
            columns: ["inspection_id"]
            isOneToOne: false
            referencedRelation: "used_vehicle_inspections"
            referencedColumns: ["id"]
          },
        ]
      }
      used_vehicle_inspections: {
        Row: {
          advisor_name: string | null
          alignment_status: string | null
          battery_status: string | null
          created_at: string
          customer_visible_notes: string | null
          fluids_status: string | null
          front_brakes: string | null
          id: string
          inspection_date: string
          inspection_status: string
          manager_approval_status: string
          mileage: number | null
          qr_token: string | null
          rear_brakes: string | null
          recon_summary: string | null
          road_test_status: string | null
          show_on_passport: boolean
          stock: string | null
          store_id: string | null
          technician_name: string | null
          technician_notes: string | null
          tenant_id: string | null
          tires_front_left: string | null
          tires_front_right: string | null
          tires_rear_left: string | null
          tires_rear_right: string | null
          updated_at: string
          vehicle_id: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string | null
          warning_lights_status: string | null
        }
        ComputedFields: never
        Insert: {
          advisor_name?: string | null
          alignment_status?: string | null
          battery_status?: string | null
          created_at?: string
          customer_visible_notes?: string | null
          fluids_status?: string | null
          front_brakes?: string | null
          id?: string
          inspection_date?: string
          inspection_status?: string
          manager_approval_status?: string
          mileage?: number | null
          qr_token?: string | null
          rear_brakes?: string | null
          recon_summary?: string | null
          road_test_status?: string | null
          show_on_passport?: boolean
          stock?: string | null
          store_id?: string | null
          technician_name?: string | null
          technician_notes?: string | null
          tenant_id?: string | null
          tires_front_left?: string | null
          tires_front_right?: string | null
          tires_rear_left?: string | null
          tires_rear_right?: string | null
          updated_at?: string
          vehicle_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
          warning_lights_status?: string | null
        }
        Update: {
          advisor_name?: string | null
          alignment_status?: string | null
          battery_status?: string | null
          created_at?: string
          customer_visible_notes?: string | null
          fluids_status?: string | null
          front_brakes?: string | null
          id?: string
          inspection_date?: string
          inspection_status?: string
          manager_approval_status?: string
          mileage?: number | null
          qr_token?: string | null
          rear_brakes?: string | null
          recon_summary?: string | null
          road_test_status?: string | null
          show_on_passport?: boolean
          stock?: string | null
          store_id?: string | null
          technician_name?: string | null
          technician_notes?: string | null
          tenant_id?: string | null
          tires_front_left?: string | null
          tires_front_right?: string | null
          tires_rear_left?: string | null
          tires_rear_right?: string | null
          updated_at?: string
          vehicle_id?: string | null
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string | null
          warning_lights_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "used_vehicle_inspections_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      used_vehicle_investment_items: {
        Row: {
          amount: number | null
          created_at: string
          detail: string | null
          id: string
          inspection_id: string
          label: string
          show_on_passport: boolean
          source: string
          stock: string | null
          tenant_id: string | null
          vehicle_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          created_at?: string
          detail?: string | null
          id?: string
          inspection_id: string
          label: string
          show_on_passport?: boolean
          source?: string
          stock?: string | null
          tenant_id?: string | null
          vehicle_id?: string | null
          vin?: string | null
        }
        Update: {
          amount?: number | null
          created_at?: string
          detail?: string | null
          id?: string
          inspection_id?: string
          label?: string
          show_on_passport?: boolean
          source?: string
          stock?: string | null
          tenant_id?: string | null
          vehicle_id?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "used_vehicle_investment_items_inspection_id_fkey"
            columns: ["inspection_id"]
            isOneToOne: false
            referencedRelation: "used_vehicle_inspections"
            referencedColumns: ["id"]
          },
        ]
      }
      user_notifications: {
        Row: {
          created_at: string
          dedupe_key: string | null
          id: string
          payload: NonNullable<Json>
          read_at: string | null
          tenant_id: string
          type: string
          user_id: string
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dedupe_key?: string | null
          id?: string
          payload?: NonNullable<Json>
          read_at?: string | null
          tenant_id: string
          type: string
          user_id: string
          vin?: string | null
        }
        Update: {
          created_at?: string
          dedupe_key?: string | null
          id?: string
          payload?: NonNullable<Json>
          read_at?: string | null
          tenant_id?: string
          type?: string
          user_id?: string
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_notifications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_notifications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      vehicle_access_grants: {
        Row: {
          created_at: string
          created_by: string | null
          ends_at: string | null
          id: string
          instance_id: string | null
          purpose: string
          relationship: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          scopes: string[]
          starts_at: string
          subject_ref: string
          subject_user_id: string
          tenant_id: string
          transaction_access_until: string | null
          verification_source: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          instance_id?: string | null
          purpose: string
          relationship: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          scopes: string[]
          starts_at: string
          subject_ref: string
          subject_user_id: string
          tenant_id: string
          transaction_access_until?: string | null
          verification_source: string
          vin: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          id?: string
          instance_id?: string | null
          purpose?: string
          relationship?: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          scopes?: string[]
          starts_at?: string
          subject_ref?: string
          subject_user_id?: string
          tenant_id?: string
          transaction_access_until?: string | null
          verification_source?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_access_grants_instance_id_tenant_id_fkey"
            columns: ["instance_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "vehicle_access_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_access_grants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_access_grants_vin_fkey"
            columns: ["vin"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["vin"]
          },
        ]
      }
      vehicle_addendum_items: {
        Row: {
          created_at: string
          customer_status: string | null
          description: string | null
          disclosure_text: string | null
          display_order: number
          external_ref: string | null
          id: string
          installer_name: string | null
          is_included: boolean
          is_installed: boolean
          is_selected: boolean
          item_type: string
          name: string
          price: number
          proof_due_at: string | null
          status_changed_at: string
          status_changed_by: string | null
          updated_at: string
          vehicle_addendum_id: string
          workflow_status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_status?: string | null
          description?: string | null
          disclosure_text?: string | null
          display_order?: number
          external_ref?: string | null
          id?: string
          installer_name?: string | null
          is_included?: boolean
          is_installed?: boolean
          is_selected?: boolean
          item_type: string
          name: string
          price?: number
          proof_due_at?: string | null
          status_changed_at?: string
          status_changed_by?: string | null
          updated_at?: string
          vehicle_addendum_id: string
          workflow_status?: string
        }
        Update: {
          created_at?: string
          customer_status?: string | null
          description?: string | null
          disclosure_text?: string | null
          display_order?: number
          external_ref?: string | null
          id?: string
          installer_name?: string | null
          is_included?: boolean
          is_installed?: boolean
          is_selected?: boolean
          item_type?: string
          name?: string
          price?: number
          proof_due_at?: string | null
          status_changed_at?: string
          status_changed_by?: string | null
          updated_at?: string
          vehicle_addendum_id?: string
          workflow_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_addendum_items_vehicle_addendum_id_fkey"
            columns: ["vehicle_addendum_id"]
            isOneToOne: false
            referencedRelation: "vehicle_addendums"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_addendums: {
        Row: {
          available_upgrades_total: number
          base_msrp: number
          created_at: string
          id: string
          installed_total: number
          selected_upgrades_total: number
          status: string
          tenant_id: string
          total_msrp: number
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          available_upgrades_total?: number
          base_msrp?: number
          created_at?: string
          id?: string
          installed_total?: number
          selected_upgrades_total?: number
          status?: string
          tenant_id: string
          total_msrp?: number
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          available_upgrades_total?: number
          base_msrp?: number
          created_at?: string
          id?: string
          installed_total?: number
          selected_upgrades_total?: number
          status?: string
          tenant_id?: string
          total_msrp?: number
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: []
      }
      vehicle_change_history: {
        Row: {
          change_origin: string
          changed_at: string
          changed_by: string | null
          created_exception_id: string | null
          field_key: string
          id: string
          new_value: string | null
          previous_value: string | null
          requires_new_document: boolean
          source: string
          tenant_id: string
          vehicle_listing_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          change_origin?: string
          changed_at?: string
          changed_by?: string | null
          created_exception_id?: string | null
          field_key: string
          id?: string
          new_value?: string | null
          previous_value?: string | null
          requires_new_document?: boolean
          source?: string
          tenant_id: string
          vehicle_listing_id?: string | null
          vin: string
        }
        Update: {
          change_origin?: string
          changed_at?: string
          changed_by?: string | null
          created_exception_id?: string | null
          field_key?: string
          id?: string
          new_value?: string | null
          previous_value?: string | null
          requires_new_document?: boolean
          source?: string
          tenant_id?: string
          vehicle_listing_id?: string | null
          vin?: string
        }
        Relationships: []
      }
      vehicle_custody_milestones: {
        Row: {
          causation_event_id: string | null
          confirmed_by: string | null
          corrects_id: string | null
          created_at: string
          from_state: string
          id: string
          idempotency_key: string | null
          instance_id: string
          milestone: string
          occurred_at: string
          occurred_tz: string | null
          reason: string | null
          seq: number
          source: string
          source_ref: string | null
          source_revision: number | null
          tenant_id: string
          to_state: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          causation_event_id?: string | null
          confirmed_by?: string | null
          corrects_id?: string | null
          created_at?: string
          from_state: string
          id?: string
          idempotency_key?: string | null
          instance_id: string
          milestone: string
          occurred_at: string
          occurred_tz?: string | null
          reason?: string | null
          seq?: never
          source: string
          source_ref?: string | null
          source_revision?: number | null
          tenant_id: string
          to_state: string
          vin: string
        }
        Update: {
          causation_event_id?: string | null
          confirmed_by?: string | null
          corrects_id?: string | null
          created_at?: string
          from_state?: string
          id?: string
          idempotency_key?: string | null
          instance_id?: string
          milestone?: string
          occurred_at?: string
          occurred_tz?: string | null
          reason?: string | null
          seq?: never
          source?: string
          source_ref?: string | null
          source_revision?: number | null
          tenant_id?: string
          to_state?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_custody_milestones_corrects_id_fkey"
            columns: ["corrects_id"]
            isOneToOne: false
            referencedRelation: "vehicle_custody_milestones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_custody_milestones_instance_id_tenant_id_fkey"
            columns: ["instance_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "vehicle_custody_milestones_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_custody_milestones_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_custody_milestones_vin_fkey"
            columns: ["vin"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["vin"]
          },
        ]
      }
      vehicle_delivery_clearance: {
        Row: {
          computed_at: string
          id: string
          reason_codes: string[]
          state: string
          tenant_id: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          computed_at?: string
          id?: string
          reason_codes?: string[]
          state: string
          tenant_id: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin: string
        }
        Update: {
          computed_at?: string
          id?: string
          reason_codes?: string[]
          state?: string
          tenant_id?: string
          vehicle_instance_id?: string | null
          vehicle_instance_link?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_delivery_clearance_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_delivery_clearance_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_delivery_clearance_vehicle_instance_id_fkey"
            columns: ["vehicle_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_documents: {
        Row: {
          caption: string | null
          created_at: string
          customer_facing: boolean
          doc_type: string
          filename: string | null
          id: string
          tenant_id: string
          uploaded_by: string | null
          uploaded_via: string
          url: string
          vehicle_listing_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          created_at?: string
          customer_facing?: boolean
          doc_type: string
          filename?: string | null
          id?: string
          tenant_id: string
          uploaded_by?: string | null
          uploaded_via?: string
          url: string
          vehicle_listing_id?: string | null
          vin: string
        }
        Update: {
          caption?: string | null
          created_at?: string
          customer_facing?: boolean
          doc_type?: string
          filename?: string | null
          id?: string
          tenant_id?: string
          uploaded_by?: string | null
          uploaded_via?: string
          url?: string
          vehicle_listing_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_documents_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_documents_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_documents_vehicle_listing_id_fkey"
            columns: ["vehicle_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_exceptions: {
        Row: {
          assigned_to: string | null
          created_at: string
          due_at: string | null
          exception_type: string
          explanation: string | null
          id: string
          recommended_action: string | null
          requires_new_document: boolean
          resolved_at: string | null
          resolved_by: string | null
          severity: string
          source_values: Json | null
          status: string
          stock_number: string | null
          tenant_id: string
          title: string
          updated_at: string
          vehicle_listing_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          created_at?: string
          due_at?: string | null
          exception_type: string
          explanation?: string | null
          id?: string
          recommended_action?: string | null
          requires_new_document?: boolean
          resolved_at?: string | null
          resolved_by?: string | null
          severity: string
          source_values?: Json | null
          status?: string
          stock_number?: string | null
          tenant_id: string
          title: string
          updated_at?: string
          vehicle_listing_id?: string | null
          vin: string
        }
        Update: {
          assigned_to?: string | null
          created_at?: string
          due_at?: string | null
          exception_type?: string
          explanation?: string | null
          id?: string
          recommended_action?: string | null
          requires_new_document?: boolean
          resolved_at?: string | null
          resolved_by?: string | null
          severity?: string
          source_values?: Json | null
          status?: string
          stock_number?: string | null
          tenant_id?: string
          title?: string
          updated_at?: string
          vehicle_listing_id?: string | null
          vin?: string
        }
        Relationships: []
      }
      vehicle_external_refs: {
        Row: {
          app: string
          created_at: string
          external_id: string
          id: string
          instance_id: string
          source_version: number | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          app: string
          created_at?: string
          external_id: string
          id?: string
          instance_id: string
          source_version?: number | null
          tenant_id: string
        }
        Update: {
          app?: string
          created_at?: string
          external_id?: string
          id?: string
          instance_id?: string
          source_version?: number | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_external_refs_instance_id_tenant_id_fkey"
            columns: ["instance_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id", "tenant_id"]
          },
          {
            foreignKeyName: "vehicle_external_refs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_external_refs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_fact_conflicts: {
        Row: {
          authority: string
          blocks_generation: boolean
          candidates: NonNullable<Json>
          created_at: string
          fact_key: string
          id: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          tenant_id: string
          updated_at: string
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          authority: string
          blocks_generation?: boolean
          candidates: NonNullable<Json>
          created_at?: string
          fact_key: string
          id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
          vehicle_id: string
        }
        Update: {
          authority?: string
          blocks_generation?: boolean
          candidates?: NonNullable<Json>
          created_at?: string
          fact_key?: string
          id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_fact_conflicts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_fact_conflicts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_fact_conflicts_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_facts: {
        Row: {
          authority: string
          confidence: string
          created_at: string
          evidence: NonNullable<Json>
          fact_key: string
          fact_value: NonNullable<Json>
          id: string
          observed_at: string
          overridden_by: string | null
          override_reason: string | null
          source_kind: string
          source_record_id: string | null
          tenant_id: string
          updated_at: string
          usable_in_copy: boolean
          vehicle_id: string
        }
        ComputedFields: never
        Insert: {
          authority: string
          confidence: string
          created_at?: string
          evidence?: NonNullable<Json>
          fact_key: string
          fact_value: NonNullable<Json>
          id?: string
          observed_at?: string
          overridden_by?: string | null
          override_reason?: string | null
          source_kind: string
          source_record_id?: string | null
          tenant_id: string
          updated_at?: string
          usable_in_copy?: boolean
          vehicle_id: string
        }
        Update: {
          authority?: string
          confidence?: string
          created_at?: string
          evidence?: NonNullable<Json>
          fact_key?: string
          fact_value?: NonNullable<Json>
          id?: string
          observed_at?: string
          overridden_by?: string | null
          override_reason?: string | null
          source_kind?: string
          source_record_id?: string | null
          tenant_id?: string
          updated_at?: string
          usable_in_copy?: boolean
          vehicle_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_facts_source_record_id_fkey"
            columns: ["source_record_id"]
            isOneToOne: false
            referencedRelation: "vehicle_source_records"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_facts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_facts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_facts_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_files: {
        Row: {
          aftermarket_installs: NonNullable<Json>
          archive_reason: string | null
          archived_at: string | null
          attached_documents: NonNullable<Json>
          available_accessories: NonNullable<Json>
          cobuyer_email: string
          cobuyer_name: string
          cobuyer_phone: string
          condition: string
          created_at: string
          created_by: string | null
          customer_email: string
          customer_info: NonNullable<Json>
          customer_name: string
          customer_phone: string
          deal_qr_token: string
          deal_status: string
          factory_equipment: NonNullable<Json>
          feed_source: string | null
          id: string
          make: string
          market_value: number
          mileage: number
          model: string
          msrp: number
          service_records: NonNullable<Json>
          signings: NonNullable<Json>
          sold_at: string | null
          stickers: NonNullable<Json>
          stock_number: string
          store_id: string | null
          tenant_id: string | null
          trim: string
          updated_at: string
          vin: string
          warranty_info: NonNullable<Json>
          year: string
        }
        ComputedFields: never
        Insert: {
          aftermarket_installs?: NonNullable<Json>
          archive_reason?: string | null
          archived_at?: string | null
          attached_documents?: NonNullable<Json>
          available_accessories?: NonNullable<Json>
          cobuyer_email?: string
          cobuyer_name?: string
          cobuyer_phone?: string
          condition?: string
          created_at?: string
          created_by?: string | null
          customer_email?: string
          customer_info?: NonNullable<Json>
          customer_name?: string
          customer_phone?: string
          deal_qr_token?: string
          deal_status?: string
          factory_equipment?: NonNullable<Json>
          feed_source?: string | null
          id?: string
          make?: string
          market_value?: number
          mileage?: number
          model?: string
          msrp?: number
          service_records?: NonNullable<Json>
          signings?: NonNullable<Json>
          sold_at?: string | null
          stickers?: NonNullable<Json>
          stock_number?: string
          store_id?: string | null
          tenant_id?: string | null
          trim?: string
          updated_at?: string
          vin: string
          warranty_info?: NonNullable<Json>
          year?: string
        }
        Update: {
          aftermarket_installs?: NonNullable<Json>
          archive_reason?: string | null
          archived_at?: string | null
          attached_documents?: NonNullable<Json>
          available_accessories?: NonNullable<Json>
          cobuyer_email?: string
          cobuyer_name?: string
          cobuyer_phone?: string
          condition?: string
          created_at?: string
          created_by?: string | null
          customer_email?: string
          customer_info?: NonNullable<Json>
          customer_name?: string
          customer_phone?: string
          deal_qr_token?: string
          deal_status?: string
          factory_equipment?: NonNullable<Json>
          feed_source?: string | null
          id?: string
          make?: string
          market_value?: number
          mileage?: number
          model?: string
          msrp?: number
          service_records?: NonNullable<Json>
          signings?: NonNullable<Json>
          sold_at?: string | null
          stickers?: NonNullable<Json>
          stock_number?: string
          store_id?: string | null
          tenant_id?: string | null
          trim?: string
          updated_at?: string
          vin?: string
          warranty_info?: NonNullable<Json>
          year?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_files_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_files_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_history_audit: {
        Row: {
          action: string
          actor: string | null
          after: Json | null
          before: Json | null
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          reason: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          after?: Json | null
          before?: Json | null
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          reason?: string | null
          tenant_id?: string | null
        }
        Update: {
          action?: string
          actor?: string | null
          after?: Json | null
          before?: Json | null
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          reason?: string | null
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_history_audit_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_history_audit_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_history_setting_keys: {
        Row: {
          allowed_scopes: string[]
          combine: string
          consumer: string
          key: string
          max_value: number | null
          min_value: number | null
          policy_status: string
          safe_default: NonNullable<Json>
          value_type: string
        }
        ComputedFields: never
        Insert: {
          allowed_scopes: string[]
          combine: string
          consumer: string
          key: string
          max_value?: number | null
          min_value?: number | null
          policy_status: string
          safe_default: NonNullable<Json>
          value_type: string
        }
        Update: {
          allowed_scopes?: string[]
          combine?: string
          consumer?: string
          key?: string
          max_value?: number | null
          min_value?: number | null
          policy_status?: string
          safe_default?: NonNullable<Json>
          value_type?: string
        }
        Relationships: []
      }
      vehicle_history_settings: {
        Row: {
          created_at: string
          id: string
          key: string
          reason: string
          scope_id: string | null
          scope_type: string
          set_by: string | null
          tenant_id: string | null
          value: NonNullable<Json>
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          key: string
          reason: string
          scope_id?: string | null
          scope_type: string
          set_by?: string | null
          tenant_id?: string | null
          value: NonNullable<Json>
          version: number
        }
        Update: {
          created_at?: string
          id?: string
          key?: string
          reason?: string
          scope_id?: string | null
          scope_type?: string
          set_by?: string | null
          tenant_id?: string | null
          value?: NonNullable<Json>
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_history_settings_key_fkey"
            columns: ["key"]
            isOneToOne: false
            referencedRelation: "vehicle_history_setting_keys"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "vehicle_history_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_history_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_identity_corrections: {
        Row: {
          before_after: Json | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          from_vin: string
          id: string
          reason: string
          record_refs: NonNullable<Json>
          requested_by: string
          status: string
          tenant_id: string
          to_vin: string
        }
        ComputedFields: never
        Insert: {
          before_after?: Json | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          from_vin: string
          id?: string
          reason: string
          record_refs: NonNullable<Json>
          requested_by: string
          status?: string
          tenant_id: string
          to_vin: string
        }
        Update: {
          before_after?: Json | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          from_vin?: string
          id?: string
          reason?: string
          record_refs?: NonNullable<Json>
          requested_by?: string
          status?: string
          tenant_id?: string
          to_vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_identity_corrections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_identity_corrections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_identity_corrections_to_vin_fkey"
            columns: ["to_vin"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["vin"]
          },
        ]
      }
      vehicle_identity_quarantine: {
        Row: {
          created_at: string
          id: string
          inbox_id: string | null
          raw_vin: string
          reason: string
          resolution: string | null
          resolved_at: string | null
          resolved_by: string | null
          source_app: string
          source_ref: string | null
          status: string
          store_id: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          inbox_id?: string | null
          raw_vin: string
          reason: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          source_app: string
          source_ref?: string | null
          status?: string
          store_id?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          inbox_id?: string | null
          raw_vin?: string
          reason?: string
          resolution?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          source_app?: string
          source_ref?: string | null
          status?: string
          store_id?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_identity_quarantine_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "integration_inbox"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_identity_quarantine_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_identity_quarantine_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_ingest_ledger: {
        Row: {
          attempt_count: number
          detail: NonNullable<Json>
          first_run_at: string
          id: string
          last_run_at: string
          reason: string
          recorded_by: string | null
          status: string
          step: string
          tenant_id: string
          vehicle_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          attempt_count?: number
          detail?: NonNullable<Json>
          first_run_at?: string
          id?: string
          last_run_at?: string
          reason: string
          recorded_by?: string | null
          status: string
          step: string
          tenant_id: string
          vehicle_id?: string | null
          vin: string
        }
        Update: {
          attempt_count?: number
          detail?: NonNullable<Json>
          first_run_at?: string
          id?: string
          last_run_at?: string
          reason?: string
          recorded_by?: string | null
          status?: string
          step?: string
          tenant_id?: string
          vehicle_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_ingest_ledger_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_ingest_ledger_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_ingest_ledger_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_instance_isolation_rollout: {
        Row: {
          backfill_report: Json | null
          backfilled_at: string | null
          backfilled_by: string | null
          enforced_at: string | null
          enforced_by: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          backfill_report?: Json | null
          backfilled_at?: string | null
          backfilled_by?: string | null
          enforced_at?: string | null
          enforced_by?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          backfill_report?: Json | null
          backfilled_at?: string | null
          backfilled_by?: string | null
          enforced_at?: string | null
          enforced_by?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_instance_isolation_rollout_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_instance_isolation_rollout_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_instances: {
        Row: {
          acquired_at: string | null
          acquisition_channel: string
          created_at: string
          custody_state: string
          disposed_at: string | null
          disposition: string | null
          id: string
          listing_id: string | null
          opened_reason: string
          previous_instance_id: string | null
          status: string
          store_id: string | null
          tenant_id: string
          updated_at: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          acquired_at?: string | null
          acquisition_channel?: string
          created_at?: string
          custody_state?: string
          disposed_at?: string | null
          disposition?: string | null
          id?: string
          listing_id?: string | null
          opened_reason?: string
          previous_instance_id?: string | null
          status?: string
          store_id?: string | null
          tenant_id: string
          updated_at?: string
          vin: string
        }
        Update: {
          acquired_at?: string | null
          acquisition_channel?: string
          created_at?: string
          custody_state?: string
          disposed_at?: string | null
          disposition?: string | null
          id?: string
          listing_id?: string | null
          opened_reason?: string
          previous_instance_id?: string | null
          status?: string
          store_id?: string | null
          tenant_id?: string
          updated_at?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_instances_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_instances_previous_instance_id_fkey"
            columns: ["previous_instance_id"]
            isOneToOne: false
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_instances_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_instances_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_instances_vin_fkey"
            columns: ["vin"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["vin"]
          },
        ]
      }
      vehicle_lifecycle: {
        Row: {
          authorized_at: string | null
          authorized_by: string | null
          created_at: string
          gate_reason: string | null
          id: string
          previous_state: string | null
          retail_ready_at: string | null
          state: string
          state_changed_at: string
          state_changed_by: string | null
          tenant_id: string
          updated_at: string
          vehicle_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          authorized_at?: string | null
          authorized_by?: string | null
          created_at?: string
          gate_reason?: string | null
          id?: string
          previous_state?: string | null
          retail_ready_at?: string | null
          state?: string
          state_changed_at?: string
          state_changed_by?: string | null
          tenant_id: string
          updated_at?: string
          vehicle_id: string
          vin: string
        }
        Update: {
          authorized_at?: string | null
          authorized_by?: string | null
          created_at?: string
          gate_reason?: string | null
          id?: string
          previous_state?: string | null
          retail_ready_at?: string | null
          state?: string
          state_changed_at?: string
          state_changed_by?: string | null
          tenant_id?: string
          updated_at?: string
          vehicle_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_lifecycle_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_lifecycle_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_lifecycle_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_listing_aliases: {
        Row: {
          alias_listing_id: string
          alias_slug: string | null
          canonical_listing_id: string
          created_at: string
          id: string
          operation_id: string
          retired_at: string | null
          retired_operation_id: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          alias_listing_id: string
          alias_slug?: string | null
          canonical_listing_id: string
          created_at?: string
          id?: string
          operation_id: string
          retired_at?: string | null
          retired_operation_id?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          alias_listing_id?: string
          alias_slug?: string | null
          canonical_listing_id?: string
          created_at?: string
          id?: string
          operation_id?: string
          retired_at?: string | null
          retired_operation_id?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_listing_aliases_alias_listing_id_fkey"
            columns: ["alias_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listing_aliases_canonical_listing_id_fkey"
            columns: ["canonical_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listing_aliases_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "inventory_dedupe_operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listing_aliases_retired_operation_id_fkey"
            columns: ["retired_operation_id"]
            isOneToOne: false
            referencedRelation: "inventory_dedupe_operations"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_listings: {
        Row: {
          advertised_price_before_doc: number | null
          archive_reason: string | null
          archived_at: string | null
          assigned_agent_id: string | null
          available_accessories: NonNullable<Json>
          blackbook: Json | null
          certification: Json | null
          closed_recall_count: number | null
          comparables: Json | null
          condition: string | null
          created_at: string
          created_by: string | null
          deal_processed_at: string | null
          dealer_discount: number | null
          dealer_snapshot: NonNullable<Json>
          default_locale: string
          description: string | null
          doc_fee: number | null
          documents: NonNullable<Json>
          enriched_at: string | null
          epa_checked_at: string | null
          epa_economy: Json | null
          factory_sticker_url: string | null
          features: NonNullable<Json>
          feed_source: string | null
          group_similar: NonNullable<Json>
          hero_image_url: string | null
          history_payload: Json | null
          history_report_url: string | null
          id: string
          in_service_date: string | null
          install_token: string
          inventory_record_id: string | null
          key_specs: NonNullable<Json>
          market_checked_at: string | null
          market_meta: Json | null
          market_payload: Json | null
          market_position: string | null
          market_value: number | null
          mc_attributes: NonNullable<Json>
          mc_raw: Json | null
          mileage: number | null
          nhtsa_safety: Json | null
          oem_sticker_checked_at: string | null
          oem_sticker_url: string | null
          open_recall_count: number | null
          orchestrated_at: string | null
          owning_store_id: string | null
          packet_modules: NonNullable<Json>
          passport_version: string
          payment_estimate: Json | null
          photo_count: number | null
          photos: NonNullable<Json>
          prep_status: Json | null
          price: number | null
          price_last_verified_at: string | null
          price_parse_notes: string | null
          price_parse_status: string | null
          price_recalculated_at: string | null
          price_source_url: string | null
          published_at: string | null
          recall_check: Json | null
          recall_checked_at: string | null
          recall_override_at: string | null
          recall_override_by: string | null
          recall_override_notes: string | null
          recall_payload: Json | null
          recall_status: string | null
          reconciled_into_listing_id: string | null
          reconciliation_operation_id: string | null
          retail_cash: number | null
          scrape_last_synced_at: string | null
          scrape_source_url: string | null
          service_records: NonNullable<Json>
          slug: string
          source_url: string | null
          status: string
          sticker_snapshot: NonNullable<Json>
          store_id: string
          suppressed_programs: NonNullable<Json>
          tenant_id: string | null
          title_verification: Json | null
          trim: string | null
          updated_at: string
          value_props: NonNullable<Json>
          vehicle_file_id: string | null
          videos: NonNullable<Json>
          view_count: number
          vin: string
          warranty_info: NonNullable<Json>
          website_price_term: string | null
          website_sale_price: number | null
          ymm: string | null
        }
        ComputedFields: never
        Insert: {
          advertised_price_before_doc?: number | null
          archive_reason?: string | null
          archived_at?: string | null
          assigned_agent_id?: string | null
          available_accessories?: NonNullable<Json>
          blackbook?: Json | null
          certification?: Json | null
          closed_recall_count?: number | null
          comparables?: Json | null
          condition?: string | null
          created_at?: string
          created_by?: string | null
          deal_processed_at?: string | null
          dealer_discount?: number | null
          dealer_snapshot?: NonNullable<Json>
          default_locale?: string
          description?: string | null
          doc_fee?: number | null
          documents?: NonNullable<Json>
          enriched_at?: string | null
          epa_checked_at?: string | null
          epa_economy?: Json | null
          factory_sticker_url?: string | null
          features?: NonNullable<Json>
          feed_source?: string | null
          group_similar?: NonNullable<Json>
          hero_image_url?: string | null
          history_payload?: Json | null
          history_report_url?: string | null
          id?: string
          in_service_date?: string | null
          install_token?: string
          inventory_record_id?: string | null
          key_specs?: NonNullable<Json>
          market_checked_at?: string | null
          market_meta?: Json | null
          market_payload?: Json | null
          market_position?: string | null
          market_value?: number | null
          mc_attributes?: NonNullable<Json>
          mc_raw?: Json | null
          mileage?: number | null
          nhtsa_safety?: Json | null
          oem_sticker_checked_at?: string | null
          oem_sticker_url?: string | null
          open_recall_count?: number | null
          orchestrated_at?: string | null
          owning_store_id?: string | null
          packet_modules?: NonNullable<Json>
          passport_version?: string
          payment_estimate?: Json | null
          photo_count?: number | null
          photos?: NonNullable<Json>
          prep_status?: Json | null
          price?: number | null
          price_last_verified_at?: string | null
          price_parse_notes?: string | null
          price_parse_status?: string | null
          price_recalculated_at?: string | null
          price_source_url?: string | null
          published_at?: string | null
          recall_check?: Json | null
          recall_checked_at?: string | null
          recall_override_at?: string | null
          recall_override_by?: string | null
          recall_override_notes?: string | null
          recall_payload?: Json | null
          recall_status?: string | null
          reconciled_into_listing_id?: string | null
          reconciliation_operation_id?: string | null
          retail_cash?: number | null
          scrape_last_synced_at?: string | null
          scrape_source_url?: string | null
          service_records?: NonNullable<Json>
          slug: string
          source_url?: string | null
          status?: string
          sticker_snapshot?: NonNullable<Json>
          store_id: string
          suppressed_programs?: NonNullable<Json>
          tenant_id?: string | null
          title_verification?: Json | null
          trim?: string | null
          updated_at?: string
          value_props?: NonNullable<Json>
          vehicle_file_id?: string | null
          videos?: NonNullable<Json>
          view_count?: number
          vin: string
          warranty_info?: NonNullable<Json>
          website_price_term?: string | null
          website_sale_price?: number | null
          ymm?: string | null
        }
        Update: {
          advertised_price_before_doc?: number | null
          archive_reason?: string | null
          archived_at?: string | null
          assigned_agent_id?: string | null
          available_accessories?: NonNullable<Json>
          blackbook?: Json | null
          certification?: Json | null
          closed_recall_count?: number | null
          comparables?: Json | null
          condition?: string | null
          created_at?: string
          created_by?: string | null
          deal_processed_at?: string | null
          dealer_discount?: number | null
          dealer_snapshot?: NonNullable<Json>
          default_locale?: string
          description?: string | null
          doc_fee?: number | null
          documents?: NonNullable<Json>
          enriched_at?: string | null
          epa_checked_at?: string | null
          epa_economy?: Json | null
          factory_sticker_url?: string | null
          features?: NonNullable<Json>
          feed_source?: string | null
          group_similar?: NonNullable<Json>
          hero_image_url?: string | null
          history_payload?: Json | null
          history_report_url?: string | null
          id?: string
          in_service_date?: string | null
          install_token?: string
          inventory_record_id?: string | null
          key_specs?: NonNullable<Json>
          market_checked_at?: string | null
          market_meta?: Json | null
          market_payload?: Json | null
          market_position?: string | null
          market_value?: number | null
          mc_attributes?: NonNullable<Json>
          mc_raw?: Json | null
          mileage?: number | null
          nhtsa_safety?: Json | null
          oem_sticker_checked_at?: string | null
          oem_sticker_url?: string | null
          open_recall_count?: number | null
          orchestrated_at?: string | null
          owning_store_id?: string | null
          packet_modules?: NonNullable<Json>
          passport_version?: string
          payment_estimate?: Json | null
          photo_count?: number | null
          photos?: NonNullable<Json>
          prep_status?: Json | null
          price?: number | null
          price_last_verified_at?: string | null
          price_parse_notes?: string | null
          price_parse_status?: string | null
          price_recalculated_at?: string | null
          price_source_url?: string | null
          published_at?: string | null
          recall_check?: Json | null
          recall_checked_at?: string | null
          recall_override_at?: string | null
          recall_override_by?: string | null
          recall_override_notes?: string | null
          recall_payload?: Json | null
          recall_status?: string | null
          reconciled_into_listing_id?: string | null
          reconciliation_operation_id?: string | null
          retail_cash?: number | null
          scrape_last_synced_at?: string | null
          scrape_source_url?: string | null
          service_records?: NonNullable<Json>
          slug?: string
          source_url?: string | null
          status?: string
          sticker_snapshot?: NonNullable<Json>
          store_id?: string
          suppressed_programs?: NonNullable<Json>
          tenant_id?: string | null
          title_verification?: Json | null
          trim?: string | null
          updated_at?: string
          value_props?: NonNullable<Json>
          vehicle_file_id?: string | null
          videos?: NonNullable<Json>
          view_count?: number
          vin?: string
          warranty_info?: NonNullable<Json>
          website_price_term?: string | null
          website_sale_price?: number | null
          ymm?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_listings_inventory_record_id_fkey"
            columns: ["inventory_record_id"]
            isOneToOne: false
            referencedRelation: "store_inventory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listings_owning_store_id_fkey"
            columns: ["owning_store_id"]
            isOneToOne: false
            referencedRelation: "dealer_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listings_reconciled_into_listing_id_fkey"
            columns: ["reconciled_into_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listings_vehicle_file_id_fkey"
            columns: ["vehicle_file_id"]
            isOneToOne: false
            referencedRelation: "vehicle_files"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_market_comparables: {
        Row: {
          adjusted_price: number | null
          advertised_price: number | null
          capped_weight: number
          certification_program: string | null
          certified: boolean | null
          comparable_vin: string | null
          condition_status: string
          created_at: string
          days_on_market: number | null
          dealer_domain: string | null
          dealer_group_id: string | null
          dealer_group_name: string | null
          dealer_id: string | null
          dealer_name: string | null
          distance_miles: number | null
          drivetrain: string | null
          evidence_ref: string
          exclusion_reasons: string[]
          history_status: string
          id: string
          inclusion_status: string
          is_duplicate: boolean
          listing_observed_at: string | null
          make: string | null
          mileage: number | null
          model: string | null
          normalized_vehicle_price: number | null
          price_basis_status: string | null
          raw_attributes: NonNullable<Json>
          raw_weight: number
          rooftop_id: string | null
          similarity_components: NonNullable<Json>
          source_observed_at: string | null
          subject_vin: string
          tenant_id: string
          tier: string | null
          trim: string | null
          valuation_id: string
          year: number | null
        }
        ComputedFields: never
        Insert: {
          adjusted_price?: number | null
          advertised_price?: number | null
          capped_weight?: number
          certification_program?: string | null
          certified?: boolean | null
          comparable_vin?: string | null
          condition_status?: string
          created_at?: string
          days_on_market?: number | null
          dealer_domain?: string | null
          dealer_group_id?: string | null
          dealer_group_name?: string | null
          dealer_id?: string | null
          dealer_name?: string | null
          distance_miles?: number | null
          drivetrain?: string | null
          evidence_ref: string
          exclusion_reasons?: string[]
          history_status?: string
          id?: string
          inclusion_status: string
          is_duplicate?: boolean
          listing_observed_at?: string | null
          make?: string | null
          mileage?: number | null
          model?: string | null
          normalized_vehicle_price?: number | null
          price_basis_status?: string | null
          raw_attributes?: NonNullable<Json>
          raw_weight?: number
          rooftop_id?: string | null
          similarity_components?: NonNullable<Json>
          source_observed_at?: string | null
          subject_vin: string
          tenant_id: string
          tier?: string | null
          trim?: string | null
          valuation_id: string
          year?: number | null
        }
        Update: {
          adjusted_price?: number | null
          advertised_price?: number | null
          capped_weight?: number
          certification_program?: string | null
          certified?: boolean | null
          comparable_vin?: string | null
          condition_status?: string
          created_at?: string
          days_on_market?: number | null
          dealer_domain?: string | null
          dealer_group_id?: string | null
          dealer_group_name?: string | null
          dealer_id?: string | null
          dealer_name?: string | null
          distance_miles?: number | null
          drivetrain?: string | null
          evidence_ref?: string
          exclusion_reasons?: string[]
          history_status?: string
          id?: string
          inclusion_status?: string
          is_duplicate?: boolean
          listing_observed_at?: string | null
          make?: string | null
          mileage?: number | null
          model?: string | null
          normalized_vehicle_price?: number | null
          price_basis_status?: string | null
          raw_attributes?: NonNullable<Json>
          raw_weight?: number
          rooftop_id?: string | null
          similarity_components?: NonNullable<Json>
          source_observed_at?: string | null
          subject_vin?: string
          tenant_id?: string
          tier?: string | null
          trim?: string | null
          valuation_id?: string
          year?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_market_comparables_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_market_comparables_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vmc_valuation_tenant_fk"
            columns: ["valuation_id", "tenant_id"]
            isOneToOne: false
            referencedRelation: "vehicle_market_valuations"
            referencedColumns: ["id", "tenant_id"]
          },
        ]
      }
      vehicle_market_valuations: {
        Row: {
          algorithm_version: string
          certification_match: boolean | null
          checked_at: string | null
          comparable_p10: number | null
          comparable_p25: number | null
          comparable_p50: number | null
          comparable_p75: number | null
          comparable_p90: number | null
          conditional_discounts: number | null
          confidence_reasons: string[]
          confidence_tier: string
          created_at: string
          data_provenance: NonNullable<Json>
          difference: number | null
          difference_percent: number | null
          displayed_total_price: number | null
          doc_fee: number | null
          effective_group_cap: number | null
          effective_rooftop_cap: number | null
          effective_sample_size: number
          eligible_primary_count: number
          expires_at: string | null
          fee_decomposition: NonNullable<Json>
          id: string
          independent_group_count: number
          independent_rooftop_count: number
          insufficient_market_diversity: boolean
          listing_id: string | null
          mandatory_add_on_source: string | null
          mandatory_add_ons_included_in_displayed_price: boolean | null
          mandatory_dealer_add_ons: number | null
          market_floor: number | null
          market_snapshot_id: string | null
          model_versions: NonNullable<Json>
          price_basis_reasons: string[]
          price_basis_status: string
          price_to_market_percent: number | null
          pricing_position_shadow: Json | null
          provider: string | null
          provider_answered_at: string | null
          provider_attempt_status: string | null
          provider_endpoint: string | null
          provider_prediction: number | null
          provider_range_high: number | null
          provider_range_low: number | null
          provider_request_fingerprint: string | null
          provider_request_params: NonNullable<Json>
          provider_response_hash: string | null
          provider_selected_field: string | null
          provider_validation: NonNullable<Json>
          raw_candidate_count: number
          relaxation_steps: string[]
          shadow_composite: Json | null
          stale_at: string | null
          status: string
          strict_concentration_satisfied: boolean | null
          subject_inputs: NonNullable<Json>
          tenant_id: string
          top_group_share: number | null
          top_rooftop_share: number | null
          total_with_mandatory_add_ons: number | null
          valuation_input_fingerprint: string | null
          vehicle_comparison_price: number | null
          vehicle_file_id: string | null
          verdict: string
          verdict_tone: string
          vin: string
          winning_tier: string | null
        }
        ComputedFields: never
        Insert: {
          algorithm_version: string
          certification_match?: boolean | null
          checked_at?: string | null
          comparable_p10?: number | null
          comparable_p25?: number | null
          comparable_p50?: number | null
          comparable_p75?: number | null
          comparable_p90?: number | null
          conditional_discounts?: number | null
          confidence_reasons?: string[]
          confidence_tier: string
          created_at?: string
          data_provenance?: NonNullable<Json>
          difference?: number | null
          difference_percent?: number | null
          displayed_total_price?: number | null
          doc_fee?: number | null
          effective_group_cap?: number | null
          effective_rooftop_cap?: number | null
          effective_sample_size?: number
          eligible_primary_count?: number
          expires_at?: string | null
          fee_decomposition?: NonNullable<Json>
          id?: string
          independent_group_count?: number
          independent_rooftop_count?: number
          insufficient_market_diversity?: boolean
          listing_id?: string | null
          mandatory_add_on_source?: string | null
          mandatory_add_ons_included_in_displayed_price?: boolean | null
          mandatory_dealer_add_ons?: number | null
          market_floor?: number | null
          market_snapshot_id?: string | null
          model_versions?: NonNullable<Json>
          price_basis_reasons?: string[]
          price_basis_status: string
          price_to_market_percent?: number | null
          pricing_position_shadow?: Json | null
          provider?: string | null
          provider_answered_at?: string | null
          provider_attempt_status?: string | null
          provider_endpoint?: string | null
          provider_prediction?: number | null
          provider_range_high?: number | null
          provider_range_low?: number | null
          provider_request_fingerprint?: string | null
          provider_request_params?: NonNullable<Json>
          provider_response_hash?: string | null
          provider_selected_field?: string | null
          provider_validation?: NonNullable<Json>
          raw_candidate_count?: number
          relaxation_steps?: string[]
          shadow_composite?: Json | null
          stale_at?: string | null
          status: string
          strict_concentration_satisfied?: boolean | null
          subject_inputs?: NonNullable<Json>
          tenant_id: string
          top_group_share?: number | null
          top_rooftop_share?: number | null
          total_with_mandatory_add_ons?: number | null
          valuation_input_fingerprint?: string | null
          vehicle_comparison_price?: number | null
          vehicle_file_id?: string | null
          verdict: string
          verdict_tone: string
          vin: string
          winning_tier?: string | null
        }
        Update: {
          algorithm_version?: string
          certification_match?: boolean | null
          checked_at?: string | null
          comparable_p10?: number | null
          comparable_p25?: number | null
          comparable_p50?: number | null
          comparable_p75?: number | null
          comparable_p90?: number | null
          conditional_discounts?: number | null
          confidence_reasons?: string[]
          confidence_tier?: string
          created_at?: string
          data_provenance?: NonNullable<Json>
          difference?: number | null
          difference_percent?: number | null
          displayed_total_price?: number | null
          doc_fee?: number | null
          effective_group_cap?: number | null
          effective_rooftop_cap?: number | null
          effective_sample_size?: number
          eligible_primary_count?: number
          expires_at?: string | null
          fee_decomposition?: NonNullable<Json>
          id?: string
          independent_group_count?: number
          independent_rooftop_count?: number
          insufficient_market_diversity?: boolean
          listing_id?: string | null
          mandatory_add_on_source?: string | null
          mandatory_add_ons_included_in_displayed_price?: boolean | null
          mandatory_dealer_add_ons?: number | null
          market_floor?: number | null
          market_snapshot_id?: string | null
          model_versions?: NonNullable<Json>
          price_basis_reasons?: string[]
          price_basis_status?: string
          price_to_market_percent?: number | null
          pricing_position_shadow?: Json | null
          provider?: string | null
          provider_answered_at?: string | null
          provider_attempt_status?: string | null
          provider_endpoint?: string | null
          provider_prediction?: number | null
          provider_range_high?: number | null
          provider_range_low?: number | null
          provider_request_fingerprint?: string | null
          provider_request_params?: NonNullable<Json>
          provider_response_hash?: string | null
          provider_selected_field?: string | null
          provider_validation?: NonNullable<Json>
          raw_candidate_count?: number
          relaxation_steps?: string[]
          shadow_composite?: Json | null
          stale_at?: string | null
          status?: string
          strict_concentration_satisfied?: boolean | null
          subject_inputs?: NonNullable<Json>
          tenant_id?: string
          top_group_share?: number | null
          top_rooftop_share?: number | null
          total_with_mandatory_add_ons?: number | null
          valuation_input_fingerprint?: string | null
          vehicle_comparison_price?: number | null
          vehicle_file_id?: string | null
          verdict?: string
          verdict_tone?: string
          vin?: string
          winning_tier?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_market_valuations_market_snapshot_id_fkey"
            columns: ["market_snapshot_id"]
            isOneToOne: false
            referencedRelation: "market_cohort_snapshots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_market_valuations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_market_valuations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_ownership_links: {
        Row: {
          created_at: string
          customer_ref: string | null
          delivered_at: string
          delivered_milestone_id: string
          id: string
          instance_id: string
          sale_ref: string
          source: string
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_ref?: string | null
          delivered_at: string
          delivered_milestone_id: string
          id?: string
          instance_id: string
          sale_ref: string
          source?: string
          tenant_id: string
          vin: string
        }
        Update: {
          created_at?: string
          customer_ref?: string | null
          delivered_at?: string
          delivered_milestone_id?: string
          id?: string
          instance_id?: string
          sale_ref?: string
          source?: string
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_ownership_links_instance_id_fkey"
            columns: ["instance_id"]
            isOneToOne: true
            referencedRelation: "vehicle_instances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_ownership_links_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_ownership_links_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_provider_states: {
        Row: {
          account_ref: string
          attempts: number
          confidence: number | null
          confidence_scale: string | null
          data_delivery_date: string | null
          detail: string | null
          last_attempt_at: string | null
          last_request_id: string | null
          next_eligible_at: string | null
          partial_fields: string[]
          product_key: string
          state: string
          updated_at: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          account_ref: string
          attempts?: number
          confidence?: number | null
          confidence_scale?: string | null
          data_delivery_date?: string | null
          detail?: string | null
          last_attempt_at?: string | null
          last_request_id?: string | null
          next_eligible_at?: string | null
          partial_fields?: string[]
          product_key: string
          state: string
          updated_at?: string
          vin: string
        }
        Update: {
          account_ref?: string
          attempts?: number
          confidence?: number | null
          confidence_scale?: string | null
          data_delivery_date?: string | null
          detail?: string | null
          last_attempt_at?: string | null
          last_request_id?: string | null
          next_eligible_at?: string | null
          partial_fields?: string[]
          product_key?: string
          state?: string
          updated_at?: string
          vin?: string
        }
        Relationships: []
      }
      vehicle_reappearance_reviews: {
        Row: {
          decided_at: string | null
          decided_by: string | null
          decision: string | null
          detected_at: string
          detected_ref: string | null
          detected_source: string
          id: string
          listing_id: string | null
          prior_custody_state: string | null
          prior_instance_id: string | null
          reason: string | null
          resulting_instance_id: string | null
          status: string
          store_id: string | null
          tenant_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          decided_at?: string | null
          decided_by?: string | null
          decision?: string | null
          detected_at?: string
          detected_ref?: string | null
          detected_source: string
          id?: string
          listing_id?: string | null
          prior_custody_state?: string | null
          prior_instance_id?: string | null
          reason?: string | null
          resulting_instance_id?: string | null
          status?: string
          store_id?: string | null
          tenant_id: string
          vin: string
        }
        Update: {
          decided_at?: string | null
          decided_by?: string | null
          decision?: string | null
          detected_at?: string
          detected_ref?: string | null
          detected_source?: string
          id?: string
          listing_id?: string | null
          prior_custody_state?: string | null
          prior_instance_id?: string | null
          reason?: string | null
          resulting_instance_id?: string | null
          status?: string
          store_id?: string | null
          tenant_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_reappearance_reviews_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_reappearance_reviews_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_reappearance_reviews_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_reappearance_reviews_vin_fkey"
            columns: ["vin"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["vin"]
          },
        ]
      }
      vehicle_snapshots: {
        Row: {
          affected_families: string[]
          content_checksum: string
          created_at: string
          has_unresolved_conflicts: boolean
          id: string
          material_changes: NonNullable<Json>
          parent_snapshot_id: string | null
          snapshot_json: NonNullable<Json>
          snapshot_version: number
          source_kinds: string[]
          tenant_id: string
          vehicle_id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          affected_families?: string[]
          content_checksum: string
          created_at?: string
          has_unresolved_conflicts?: boolean
          id?: string
          material_changes?: NonNullable<Json>
          parent_snapshot_id?: string | null
          snapshot_json: NonNullable<Json>
          snapshot_version: number
          source_kinds?: string[]
          tenant_id: string
          vehicle_id: string
          vin: string
        }
        Update: {
          affected_families?: string[]
          content_checksum?: string
          created_at?: string
          has_unresolved_conflicts?: boolean
          id?: string
          material_changes?: NonNullable<Json>
          parent_snapshot_id?: string | null
          snapshot_json?: NonNullable<Json>
          snapshot_version?: number
          source_kinds?: string[]
          tenant_id?: string
          vehicle_id?: string
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_snapshots_parent_snapshot_id_fkey"
            columns: ["parent_snapshot_id"]
            isOneToOne: false
            referencedRelation: "vehicle_snapshots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_snapshots_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_source_records: {
        Row: {
          billable: boolean
          created_at: string
          id: string
          payload: NonNullable<Json>
          payload_checksum: string
          request_reason: string | null
          retrieved_at: string
          source_kind: string
          source_name: string
          tenant_id: string
          vehicle_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          billable?: boolean
          created_at?: string
          id?: string
          payload: NonNullable<Json>
          payload_checksum: string
          request_reason?: string | null
          retrieved_at?: string
          source_kind: string
          source_name: string
          tenant_id: string
          vehicle_id?: string | null
          vin: string
        }
        Update: {
          billable?: boolean
          created_at?: string
          id?: string
          payload?: NonNullable<Json>
          payload_checksum?: string
          request_reason?: string | null
          retrieved_at?: string
          source_kind?: string
          source_name?: string
          tenant_id?: string
          vehicle_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_source_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_source_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_source_records_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicle_value_history: {
        Row: {
          below_market: number | null
          captured_at: string
          created_at: string
          id: string
          listing_price: number | null
          market_value: number | null
          payload: Json | null
          position: string | null
          source: string | null
          tenant_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          below_market?: number | null
          captured_at?: string
          created_at?: string
          id?: string
          listing_price?: number | null
          market_value?: number | null
          payload?: Json | null
          position?: string | null
          source?: string | null
          tenant_id?: string | null
          vin: string
        }
        Update: {
          below_market?: number | null
          captured_at?: string
          created_at?: string
          id?: string
          listing_price?: number | null
          market_value?: number | null
          payload?: Json | null
          position?: string | null
          source?: string | null
          tenant_id?: string | null
          vin?: string
        }
        Relationships: []
      }
      vehicle_work_events: {
        Row: {
          company_name: string | null
          content_hash: string | null
          correction_of: string | null
          created_at: string
          created_by: string | null
          event_type: string
          id: string
          listing_id: string | null
          locked: boolean
          notes: string | null
          photos: NonNullable<Json>
          reason: string | null
          ro_number: string | null
          signature_data: string | null
          signature_type: string | null
          signer_name: string | null
          status: string
          tasks: NonNullable<Json>
          tech_name: string | null
          tenant_id: string
          updated_at: string
          user_agent: string | null
          vin: string
          visit_number: number | null
        }
        ComputedFields: never
        Insert: {
          company_name?: string | null
          content_hash?: string | null
          correction_of?: string | null
          created_at?: string
          created_by?: string | null
          event_type: string
          id?: string
          listing_id?: string | null
          locked?: boolean
          notes?: string | null
          photos?: NonNullable<Json>
          reason?: string | null
          ro_number?: string | null
          signature_data?: string | null
          signature_type?: string | null
          signer_name?: string | null
          status?: string
          tasks?: NonNullable<Json>
          tech_name?: string | null
          tenant_id: string
          updated_at?: string
          user_agent?: string | null
          vin: string
          visit_number?: number | null
        }
        Update: {
          company_name?: string | null
          content_hash?: string | null
          correction_of?: string | null
          created_at?: string
          created_by?: string | null
          event_type?: string
          id?: string
          listing_id?: string | null
          locked?: boolean
          notes?: string | null
          photos?: NonNullable<Json>
          reason?: string | null
          ro_number?: string | null
          signature_data?: string | null
          signature_type?: string | null
          signer_name?: string | null
          status?: string
          tasks?: NonNullable<Json>
          tech_name?: string | null
          tenant_id?: string
          updated_at?: string
          user_agent?: string | null
          vin?: string
          visit_number?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_work_events_correction_of_fkey"
            columns: ["correction_of"]
            isOneToOne: false
            referencedRelation: "vehicle_work_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_work_events_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_work_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_work_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicles: {
        Row: {
          created_at: string
          first_seen_at: string
          id: string
          vin: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          first_seen_at?: string
          id?: string
          vin: string
        }
        Update: {
          created_at?: string
          first_seen_at?: string
          id?: string
          vin?: string
        }
        Relationships: []
      }
      vin_queue: {
        Row: {
          condition: string | null
          decoded_data: NonNullable<Json>
          id: string
          mileage: string
          notes: string
          scanned_at: string
          status: string
          stock_number: string
          store_id: string | null
          tenant_id: string | null
          updated_at: string
          user_id: string | null
          vin: string
        }
        ComputedFields: never
        Insert: {
          condition?: string | null
          decoded_data?: NonNullable<Json>
          id?: string
          mileage?: string
          notes?: string
          scanned_at?: string
          status?: string
          stock_number?: string
          store_id?: string | null
          tenant_id?: string | null
          updated_at?: string
          user_id?: string | null
          vin: string
        }
        Update: {
          condition?: string | null
          decoded_data?: NonNullable<Json>
          id?: string
          mileage?: string
          notes?: string
          scanned_at?: string
          status?: string
          stock_number?: string
          store_id?: string | null
          tenant_id?: string | null
          updated_at?: string
          user_id?: string | null
          vin?: string
        }
        Relationships: [
          {
            foreignKeyName: "vin_queue_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vin_queue_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      waitlist_signups: {
        Row: {
          city: string | null
          created_at: string
          current_provider: string | null
          dealership_name: string
          email: string
          full_name: string
          id: string
          monthly_volume: string | null
          notes: string | null
          oem_brands: string | null
          phone: string | null
          role: string | null
          rooftops: string | null
          source: string | null
          state: string | null
          status: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          created_at?: string
          current_provider?: string | null
          dealership_name: string
          email: string
          full_name: string
          id?: string
          monthly_volume?: string | null
          notes?: string | null
          oem_brands?: string | null
          phone?: string | null
          role?: string | null
          rooftops?: string | null
          source?: string | null
          state?: string | null
          status?: string
          user_agent?: string | null
        }
        Update: {
          city?: string | null
          created_at?: string
          current_provider?: string | null
          dealership_name?: string
          email?: string
          full_name?: string
          id?: string
          monthly_volume?: string | null
          notes?: string | null
          oem_brands?: string | null
          phone?: string | null
          role?: string | null
          rooftops?: string | null
          source?: string | null
          state?: string | null
          status?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      warranty_records: {
        Row: {
          coverage_type: string
          created_at: string
          customer_name: string
          id: string
          notes: string
          product_id: string
          product_name: string
          provider: string
          registration_number: string
          status: string
          store_id: string | null
          tenant_id: string
          updated_at: string
          vehicle_vin: string
          vehicle_ymm: string
          warranty_end: string | null
          warranty_start: string | null
        }
        ComputedFields: never
        Insert: {
          coverage_type?: string
          created_at?: string
          customer_name?: string
          id?: string
          notes?: string
          product_id?: string
          product_name?: string
          provider?: string
          registration_number?: string
          status?: string
          store_id?: string | null
          tenant_id: string
          updated_at?: string
          vehicle_vin: string
          vehicle_ymm?: string
          warranty_end?: string | null
          warranty_start?: string | null
        }
        Update: {
          coverage_type?: string
          created_at?: string
          customer_name?: string
          id?: string
          notes?: string
          product_id?: string
          product_name?: string
          provider?: string
          registration_number?: string
          status?: string
          store_id?: string | null
          tenant_id?: string
          updated_at?: string
          vehicle_vin?: string
          vehicle_ymm?: string
          warranty_end?: string | null
          warranty_start?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "warranty_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "warranty_records_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      zebra_print_jobs: {
        Row: {
          created_at: string
          id: string
          label_type: string
          printer_name: string
          status: string
          stock_number: string
          store_id: string | null
          tenant_id: string
          vin: string
          ymm: string
          zpl_content: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          label_type: string
          printer_name?: string
          status?: string
          stock_number?: string
          store_id?: string | null
          tenant_id: string
          vin: string
          ymm?: string
          zpl_content: string
        }
        Update: {
          created_at?: string
          id?: string
          label_type?: string
          printer_name?: string
          status?: string
          stock_number?: string
          store_id?: string | null
          tenant_id?: string
          vin?: string
          ymm?: string
          zpl_content?: string
        }
        Relationships: [
          {
            foreignKeyName: "zebra_print_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "zebra_print_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      addendum_signings_full: {
        Row: {
          acknowledgments: Json | null
          addendum_id: string | null
          content_hash: string | null
          deal_token_id: string | null
          delivery_mileage: number | null
          id: string | null
          ip_address: string | null
          prep_sign_off_id: string | null
          signature_type: string | null
          signed_at: string | null
          signer_email: string | null
          signer_name: string | null
          signer_phone: string | null
          signer_type: string | null
          tenant_id: string | null
          tenant_name: string | null
          vehicle_listing_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "addendum_signings_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "addendums"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_addendum_id_fkey"
            columns: ["addendum_id"]
            isOneToOne: false
            referencedRelation: "deal_reconsent_required"
            referencedColumns: ["addendum_id"]
          },
          {
            foreignKeyName: "addendum_signings_deal_token_id_fkey"
            columns: ["deal_token_id"]
            isOneToOne: false
            referencedRelation: "deal_signing_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_prep_sign_off_id_fkey"
            columns: ["prep_sign_off_id"]
            isOneToOne: false
            referencedRelation: "prep_sign_offs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendum_signings_vehicle_listing_id_fkey"
            columns: ["vehicle_listing_id"]
            isOneToOne: false
            referencedRelation: "vehicle_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_engagement_document_summary: {
        Row: {
          document_id: string | null
          document_title: string | null
          document_type: string | null
          downloads: number | null
          last_opened_at: string | null
          opens: number | null
          prints: number | null
          tenant_id: string | null
          total_events: number | null
          unique_sessions: number | null
          vehicle_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      customer_engagement_vehicle_summary: {
        Row: {
          cta_clicks: number | null
          document_opens: number | null
          first_engaged_at: string | null
          last_engaged_at: string | null
          leads: number | null
          packet_opens: number | null
          passport_opens: number | null
          sticker_scans: number | null
          stock: string | null
          tenant_id: string | null
          total_events: number | null
          unique_sessions: number | null
          vehicle_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      deal_reconsent_required: {
        Row: {
          addendum_id: string | null
          revision_reason: string | null
          revision_required_at: string | null
          tenant_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Insert: {
          addendum_id?: string | null
          revision_reason?: string | null
          revision_required_at?: string | null
          tenant_id?: string | null
          vin?: string | null
        }
        Update: {
          addendum_id?: string | null
          revision_reason?: string | null
          revision_required_at?: string | null
          tenant_id?: string | null
          vin?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "addendums_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "addendums_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      oem_document_copy_backlog: {
        Row: {
          attempts: number | null
          brand: string | null
          detail: string | null
          document_kind: string | null
          last_attempt_at: string | null
          model: string | null
          model_year: number | null
          outcome: string | null
          retry_after: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number | null
          brand?: string | null
          detail?: string | null
          document_kind?: string | null
          last_attempt_at?: string | null
          model?: string | null
          model_year?: number | null
          outcome?: string | null
          retry_after?: never
          tenant_id?: string | null
        }
        Update: {
          attempts?: number | null
          brand?: string | null
          detail?: string | null
          document_kind?: string | null
          last_attempt_at?: string | null
          model?: string | null
          model_year?: number | null
          outcome?: string | null
          retry_after?: never
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "oem_document_copy_attempts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oem_document_copy_attempts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      passport_delivery_request_summary: {
        Row: {
          delivered_requests: number | null
          last_requested_at: string | null
          leads_created: number | null
          phone_captured: number | null
          stock: string | null
          tenant_id: string | null
          total_requests: number | null
          trade_intent_count: number | null
          vehicle_id: string | null
          verified_requests: number | null
          vin: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      tenant_summary: {
        Row: {
          active_apps: number | null
          app_slugs: string[] | null
          created_at: string | null
          domain: string | null
          id: string | null
          is_active: boolean | null
          last_activity: string | null
          member_count: number | null
          name: string | null
          slug: string | null
          source: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          active_apps?: never
          app_slugs?: never
          created_at?: string | null
          domain?: string | null
          id?: string | null
          is_active?: boolean | null
          last_activity?: never
          member_count?: never
          name?: string | null
          slug?: string | null
          source?: string | null
          updated_at?: string | null
        }
        Update: {
          active_apps?: never
          app_slugs?: never
          created_at?: string | null
          domain?: string | null
          id?: string | null
          is_active?: boolean | null
          last_activity?: never
          member_count?: never
          name?: string | null
          slug?: string | null
          source?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      vehicle_identity_duplicates: {
        Row: {
          listing_count: number | null
          listing_ids: string[] | null
          tenant_id: string | null
          vin: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "vehicle_listings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenant_summary"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicle_listings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      _audit_chain_payload: {
        Args: {
          _action: string
          _created_at: string
          _details: Json
          _entity_id: string
          _entity_type: string
          _prev_hash: string
          _store_id: string
          _user_email: string
        }
        Returns: string
      }
      _evidence_is_tenant_role: {
        Args: { p_roles: string[]; p_tenant: string }
        Returns: boolean
      }
      _evidence_ledger_append: {
        Args: {
          p_backfilled: boolean
          p_event: string
          p_id: string
          p_row_hash: string
          p_table: string
          p_tenant: string
        }
        Returns: undefined
      }
      _evidence_row_hash: {
        Args: { p_row: Json; p_table: string }
        Returns: string
      }
      _evidence_table_config: {
        Args: { p_table: string }
        Returns: {
          guarded: boolean
          ledgered: boolean
          mutable_columns: string[]
          nullable_fk_columns: string[]
          purgeable: boolean
          set_once_columns: string[]
          table_name: string
          tenant_column: string
          time_column: string
          vin_column: string | null
        }
        SetofOptions: {
          from: "*"
          to: "evidence_integrity_tables"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _fi_deal_addendum: {
        Args: { p_addendum_id: string }
        Returns: {
          accepted_at: string | null
          accepted_by: string | null
          addendum_date: string | null
          cobuyer_name: string | null
          cobuyer_signature_data: string | null
          cobuyer_signature_type: string | null
          cobuyer_signed_at: string | null
          content_hash: string | null
          created_at: string
          created_by: string | null
          customer_email: string | null
          customer_info: NonNullable<Json>
          customer_ip: string | null
          customer_name: string | null
          customer_signature_data: string | null
          customer_signature_type: string | null
          customer_signed_at: string | null
          deal_number: string | null
          dealer_snapshot: Json | null
          delivered_at: string | null
          delivered_by: string | null
          delivery_mileage: number | null
          employee_name: string | null
          employee_signature_data: string | null
          employee_signature_type: string | null
          employee_signed_at: string | null
          esign_consent: Json | null
          expected_total: number | null
          financing_input: Json | null
          frozen_snapshot: Json | null
          getready_dispatched_at: string | null
          id: string
          initials: Json | null
          lifecycle_status: string
          listing_slug: string | null
          locked_at: string | null
          optional_selections: Json | null
          price_overrides: Json | null
          price_verification_delta: number | null
          price_verification_method: string | null
          price_verification_status: string
          price_verified: boolean
          price_verified_at: string | null
          products_snapshot: NonNullable<Json>
          ready_at: string | null
          revised_from_id: string | null
          revision_reason: string | null
          revision_required_at: string | null
          sb766_add_on_precontract: Json | null
          sb766_financing_disclosure: Json | null
          sb766_three_day_return_ack: boolean | null
          scraped_advertised_price: number | null
          selling_price: number | null
          signing_location: Json | null
          signing_token: string | null
          status: string
          sticker_match_ack: boolean | null
          store_id: string | null
          tenant_id: string | null
          total_installed: number | null
          total_with_optional: number | null
          updated_at: string
          user_agent: string | null
          vehicle_file_id: string | null
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vehicle_price: number | null
          vehicle_state: string | null
          vehicle_stock: string | null
          vehicle_vin: string | null
          vehicle_ymm: string | null
          version_label: string | null
          warranty_ack: boolean | null
        }
        SetofOptions: {
          from: "*"
          to: "addendums"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      _fi_insert_record: {
        Args: {
          a: Omit<
            Database["public"]["Tables"]["addendums"]["Row"],
            Database["public"]["Tables"]["addendums"]["ComputedFields"]
          >
          p_details: Json
          p_kind: string
          p_signer: string
        }
        Returns: string
      }
      _fi_int: {
        Args: { hi: number; k: string; lo: number; v: Json }
        Returns: number
      }
      _fi_num: {
        Args: { hi: number; k: string; lo: number; v: Json }
        Returns: number
      }
      accept_addendum: { Args: { _addendum_id: string }; Returns: Json }
      activate_bundled_entitlement: {
        Args: { _app_slug?: string; _tenant_id: string }
        Returns: boolean
      }
      active_vehicle_instance: {
        Args: { p_tenant: string; p_vin: string }
        Returns: string
      }
      addendum_lineage_root: {
        Args: { p_addendum_id: string }
        Returns: string
      }
      admin_clear_synced_inventory: {
        Args: { _tenant_id: string }
        Returns: Json
      }
      admin_create_tenant: {
        Args: {
          _app_slug?: string
          _domain: string
          _name: string
          _owner_email: string
          _plan_tier?: string
          _slug: string
          _trial_days?: number
        }
        Returns: string
      }
      admin_doc_fee_change_apply: {
        Args: {
          p_amount: number
          p_enabled: boolean
          p_expected_version: number
          p_idempotency_key: string
          p_include_archived?: boolean
          p_tenant_id: string
        }
        Returns: Json
      }
      admin_doc_fee_change_preview: {
        Args: {
          p_amount: number
          p_enabled: boolean
          p_include_archived?: boolean
          p_tenant_id: string
        }
        Returns: Json
      }
      admin_feed_last_success: {
        Args: { p_tenant_id: string }
        Returns: string
      }
      admin_invite_member: {
        Args: { _email: string; _role?: string; _tenant_id: string }
        Returns: string
      }
      admin_job_status: { Args: { p_tenant_id: string }; Returns: Json[] }
      admin_link_autocurb: {
        Args: { p_autocurb_id: string; p_profile: Json; p_tenant_id: string }
        Returns: undefined
      }
      admin_override_entitlement: {
        Args: {
          _app_slug: string
          _expires_at?: string
          _plan_tier: string
          _seat_limit?: number
          _status: string
          _tenant_id: string
        }
        Returns: string
      }
      admin_policy_version: { Args: { p_tenant_id: string }; Returns: number }
      admin_purge_tenant_market_evidence: {
        Args: { p_reason: string; p_tenant_id: string }
        Returns: {
          comparables_deleted: number
          valuations_deleted: number
        }[]
      }
      admin_set_member_role: {
        Args: { _member_id: string; _role: string }
        Returns: boolean
      }
      admin_set_tenant_active: {
        Args: { _active: boolean; _tenant_id: string }
        Returns: boolean
      }
      admin_set_tenant_features: {
        Args: { _patch: Json; _tenant_id: string }
        Returns: undefined
      }
      admin_tenant_member_ok: {
        Args: { p_tenant_id: string }
        Returns: boolean
      }
      advertised_price_crawl_health: {
        Args: { _tenant_id?: string }
        Returns: {
          newest_attempt: string
          oldest_failure: string
          outcome: string
          sample_detail: string
          total_attempts: number
          vins: number
        }[]
      }
      advertised_price_crawl_queue: {
        Args: { _limit?: number; _tenant_id?: string }
        Returns: {
          advertised_price: number
          captured_at: string
          captured_by: string | null
          captured_method: string | null
          created_at: string
          id: string
          notes: string | null
          screenshot_bucket: string
          screenshot_sha256: string | null
          screenshot_url: string | null
          source_channel: string
          source_url: string | null
          store_id: string | null
          tenant_id: string
          updated_at: string
          vehicle_instance_id: string | null
          vehicle_instance_link: string | null
          vin: string
        }[]
        SetofOptions: {
          from: "*"
          to: "advertised_prices"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      append_vehicle_document: {
        Args: { _doc: Json; _vehicle_id: string }
        Returns: Json
      }
      apply_payment_estimator_settings: {
        Args: {
          _base_version: number
          _config: Json
          _request_id: string
          _store_id: string
          _tenant_id: string
        }
        Returns: Json
      }
      approve_description_version: {
        Args: {
          p_approve?: boolean
          p_case_id: string
          p_note?: string
          p_version_id: string
        }
        Returns: Json
      }
      archive_description_case: {
        Args: { p_case_id: string; p_reason?: string; p_system?: boolean }
        Returns: boolean
      }
      assert_tenant_member_or_service: {
        Args: { p_tenant_id: string }
        Returns: undefined
      }
      assign_compliance_issue_owner: {
        Args: {
          p_issue_key: string
          p_owner_user_id?: string
          p_tenant_id: string
        }
        Returns: Json
      }
      assign_safety_inspection: {
        Args: { p_inspection_id: string; p_user_id: string }
        Returns: Json
      }
      attach_title_document: {
        Args: {
          _doc_type: string
          _filename?: string
          _path: string
          _token: string
        }
        Returns: Json
      }
      authorize_vehicle_for_get_ready: {
        Args: { p_note?: string; p_vehicle_id: string }
        Returns: Json
      }
      autocurb_cancel_subscription: {
        Args: { p_stripe_subscription_id: string }
        Returns: number
      }
      autocurb_sync_entitlements: {
        Args: { p_items: Json; p_tenant_id: string }
        Returns: undefined
      }
      autocurb_upsert_dealer: {
        Args: {
          p_autocurb_tenant_id: string
          p_autocurb_tier: string
          p_autolabels_tier?: string
          p_bundle_autolabels: boolean
          p_dealer_name: string
          p_expires_at?: string
          p_state: string
          p_stripe_customer_id?: string
          p_stripe_subscription_id?: string
          p_user_email: string
          p_user_id: string
        }
        Returns: string
      }
      autofilm_mpi_clean_view: { Args: { p_view: Json }; Returns: Json }
      autofilm_mpi_ingest: {
        Args: {
          p_approved_at?: string
          p_event_id: string
          p_event_type: string
          p_expires_at?: string
          p_inspection_id: string
          p_occurred_at: string
          p_tenant: string
          p_view?: Json
          p_vin: string
        }
        Returns: Json
      }
      autofilm_mpi_public: { Args: { p_slug: string }; Returns: Json }
      autofilm_ownership_apply: { Args: { p_event: Json }; Returns: Json }
      autospy_access_allocate: {
        Args: { p_scope: string; p_user: string; p_visit: string }
        Returns: string
      }
      autospy_accountability_authorized_candidate: {
        Args: {
          p_action: string
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: boolean
      }
      autospy_admit_own_price_receipt_candidate: {
        Args: { p_actor: string; p_reason: string; p_receipt: string }
        Returns: Json
      }
      autospy_appearance_save: {
        Args: {
          p_actor: string
          p_enabled: string[]
          p_expected_version: number
          p_mode: string
          p_selected: string
        }
        Returns: string
      }
      autospy_apply_billing_event: {
        Args: {
          p_billing_ref: string
          p_cancel_at_end: boolean
          p_event_created_at: string
          p_event_id: string
          p_oem: string
          p_paid_through: string
          p_payload_sha256: string
          p_plan: string
          p_rooftop_id: string
          p_status: string
          p_tenant_id: string
        }
        Returns: string
      }
      autospy_claim_vin_enrichment: {
        Args: {
          p_claim: string
          p_purpose: string
          p_ttl_seconds?: number
          p_vins: string[]
        }
        Returns: {
          vin: string
        }[]
      }
      autospy_competitor_reserve: {
        Args: {
          p_context: Json
          p_dedupe_key: string
          p_estimated_cost_usd: number
          p_limit: number
          p_product_key: string
          p_provider_event_id: number
          p_reason: string
          p_store_id: string
        }
        Returns: Json
      }
      autospy_existing_dealer_readiness_read_candidate: {
        Args: {
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_feed_identity_digest_candidate: {
        Args: { p_identity: Json }
        Returns: string
      }
      autospy_live_dashboard_lease_candidate: {
        Args: {
          p_contract: string
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
          p_watchlist_fingerprint: string
          p_watchlist_version: number
        }
        Returns: Json
      }
      autospy_live_inventory_bridge_candidate: {
        Args: {
          p_contract: string
          p_decoder: string
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_management_action_role_candidate: {
        Args: { p_action: string; p_role: string }
        Returns: boolean
      }
      autospy_management_actor_candidate: {
        Args: { p_tenant: string }
        Returns: {
          accepted_at: string | null
          autospy_authority_generation: string
          id: string
          invited_at: string
          invited_by: string | null
          invited_email: string | null
          role: string
          tenant_id: string
          user_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "tenant_members"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      autospy_management_auth_uid_candidate: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      autospy_management_grant_provision_candidate: {
        Args: {
          p_action: string
          p_command: string
          p_expected_revision: number
          p_expires: string
          p_member: string
          p_oem: string
          p_reason: string
          p_store: string
          p_tenant: string
        }
        Returns: Json
      }
      autospy_management_grant_revoke_candidate: {
        Args: {
          p_action: string
          p_command: string
          p_expected_revision: number
          p_reason: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_authority_until_candidate: {
        Args: {
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: string
      }
      autospy_morning_current_packet_candidate: {
        Args: {
          p_policy: Omit<
            Database["public"]["Tables"]["autospy_morning_policies_v2_candidate"]["Row"],
            Database["public"]["Tables"]["autospy_morning_policies_v2_candidate"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      autospy_morning_delivery_configure_candidate: {
        Args: {
          p_command: string
          p_enabled: boolean
          p_expected_revision: number
          p_policy_revision: number
          p_reason: string
          p_valid_until: string
          p_watchlist: string
          p_window_seconds: number
        }
        Returns: Json
      }
      autospy_morning_due_candidate: {
        Args: { p_day: string; p_time: string; p_zone: string }
        Returns: string
      }
      autospy_morning_inbox_item_version_candidate: {
        Args: {
          p_delivery: Omit<
            Database["public"]["Tables"]["autospy_morning_delivery_controls_v2_candidate"]["Row"],
            Database["public"]["Tables"]["autospy_morning_delivery_controls_v2_candidate"]["ComputedFields"]
          >
          p_intent: Omit<
            Database["public"]["Tables"]["autospy_morning_notification_intents_v2_candidate"]["Row"],
            Database["public"]["Tables"]["autospy_morning_notification_intents_v2_candidate"]["ComputedFields"]
          >
          p_report: Omit<
            Database["public"]["Tables"]["autospy_morning_reports_v2_candidate"]["Row"],
            Database["public"]["Tables"]["autospy_morning_reports_v2_candidate"]["ComputedFields"]
          >
        }
        Returns: string
      }
      autospy_morning_inbox_lease_candidate: {
        Args: {
          p_catalog_fingerprint: string
          p_contract: string
          p_decoder: string
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_inbox_list_candidate: {
        Args: {
          p_contract: string
          p_decoder: string
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_inbox_seen_candidate: {
        Args: {
          p_command: string
          p_contract: string
          p_decoder: string
          p_item_version: string
          p_oem: string
          p_report: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_inbox_seen_lock_candidate: {
        Args: { p_stage: number }
        Returns: undefined
      }
      autospy_morning_intent_condition_candidate: {
        Args: {
          p_day: string
          p_due: string
          p_expires: string
          p_published: string
          p_weekdays: number[]
        }
        Returns: string
      }
      autospy_morning_notification_list_candidate: {
        Args: {
          p_contract: string
          p_decoder: string
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_packet_expiry_candidate: {
        Args: { p_packet: Json }
        Returns: string
      }
      autospy_morning_policy_configure_candidate: {
        Args: {
          p_command: string
          p_contract: string
          p_decoder: string
          p_delivery_time: string
          p_enabled: boolean
          p_expected_revision: number
          p_publisher: string
          p_reason: string
          p_recipients: string[]
          p_timezone: string
          p_valid_until: string
          p_watchlist: string
          p_weekdays: number[]
        }
        Returns: Json
      }
      autospy_morning_report_lease_candidate: {
        Args: {
          p_contract: string
          p_decoder: string
          p_oem: string
          p_report: string
          p_source_fingerprint: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_report_list_candidate: {
        Args: {
          p_contract: string
          p_decoder: string
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_report_list_lease_candidate: {
        Args: {
          p_catalog_fingerprint: string
          p_contract: string
          p_decoder: string
          p_oem: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_report_metadata_candidate: {
        Args: {
          p_report: Omit<
            Database["public"]["Tables"]["autospy_morning_reports_v2_candidate"]["Row"],
            Database["public"]["Tables"]["autospy_morning_reports_v2_candidate"]["ComputedFields"]
          >
          p_status: string
        }
        Returns: Json
      }
      autospy_morning_report_publish_candidate: {
        Args: { p_contract: string; p_decoder: string; p_watchlist: string }
        Returns: Json
      }
      autospy_morning_report_read_candidate: {
        Args: {
          p_contract: string
          p_decoder: string
          p_oem: string
          p_report: string
          p_store: string
          p_tenant: string
          p_user: string
        }
        Returns: Json
      }
      autospy_morning_source_fingerprint_candidate: {
        Args: { p_packet: Json }
        Returns: string
      }
      autospy_operator_pilot_end: {
        Args: {
          p_actor: string
          p_oem: string
          p_reason: string
          p_rooftop: string
          p_tenant: string
        }
        Returns: string
      }
      autospy_operator_pilot_start: {
        Args: {
          p_actor: string
          p_days: number
          p_oem: string
          p_reason: string
          p_rooftop: string
          p_tenant: string
        }
        Returns: Json
      }
      autospy_operator_release_stop: {
        Args: {
          p_actor: string
          p_enabled: boolean
          p_reason: string
          p_scope: string
        }
        Returns: string
      }
      autospy_purge_expired: { Args: { p_now?: string }; Returns: Json }
      autospy_rollout_cycle_claim: {
        Args: {
          p_cycle_id: string
          p_lease_ms: number
          p_now: string
          p_worker: string
        }
        Returns: boolean
      }
      autospy_rollout_cycle_get_step: {
        Args: { p_cycle_id: string; p_step: string }
        Returns: Json
      }
      autospy_rollout_cycle_put_step: {
        Args: {
          p_attempts: number
          p_cycle_id: string
          p_error: string
          p_output: Json
          p_status: string
          p_step: string
        }
        Returns: undefined
      }
      autospy_rollout_cycle_release: {
        Args: { p_cycle_id: string; p_worker: string }
        Returns: undefined
      }
      autospy_rollout_dispatch: {
        Args: { p_request_id: string }
        Returns: boolean
      }
      autospy_rollout_emergency_stop: {
        Args: { p_actor: string }
        Returns: undefined
      }
      autospy_rollout_note: {
        Args: {
          p_key: string
          p_kind: string
          p_message: string
          p_scope: string
          p_severity: string
        }
        Returns: undefined
      }
      autospy_rollout_reconcile: {
        Args: {
          p_actor: string
          p_charged_microusd: number
          p_evidence_ref: string
          p_request_id: string
        }
        Returns: boolean
      }
      autospy_rollout_reserve: {
        Args: {
          p_caller: string
          p_category: string
          p_endpoint: string
          p_environment: string
          p_estimate_microusd?: number
          p_priority: string
          p_product: string
          p_request_id: string
          p_rooftop_id: string
          p_run_id: string
          p_tenant_id: string
          p_units: number
        }
        Returns: Json
      }
      autospy_rollout_settle: {
        Args: {
          p_charged_microusd?: number
          p_outcome: string
          p_request_id: string
        }
        Returns: string
      }
      autospy_rollout_snapshot_get: {
        Args: { p_snapshot_id: string }
        Returns: Json
      }
      autospy_rollout_snapshot_put: {
        Args: {
          p_body: Json
          p_business_date: string
          p_cycle_id: string
          p_rooftop_id: string
          p_snapshot_id: string
        }
        Returns: Json
      }
      autospy_rollout_summary: { Args: { p_at?: string }; Returns: Json }
      autospy_rollout_used: {
        Args: {
          p_at: string
          p_key: string
          p_kind: string
          p_period: string
          p_run: string
        }
        Returns: number
      }
      autospy_set_competitor_tier: {
        Args: {
          p_actor: string
          p_allowance: number
          p_code: string
          p_enabled: boolean
          p_expected_version: number
          p_reason: string
        }
        Returns: number
      }
      autospy_set_rooftop_competitor_capacity: {
        Args: {
          p_actor: string
          p_expected_version: number
          p_override: number
          p_reason: string
          p_rooftop: string
          p_tenant: string
          p_tier: string
        }
        Returns: number
      }
      autospy_territory_accept: {
        Args: {
          p_actor: string
          p_allocation: string
          p_contract_ref: string
          p_effective: string
          p_expires: string
        }
        Returns: string
      }
      autospy_territory_availability: {
        Args: { p_tenant: string; p_territory: string }
        Returns: string
      }
      autospy_territory_hold: {
        Args: { p_actor: string; p_allocation: string; p_hold_hours: number }
        Returns: string
      }
      autospy_territory_release: {
        Args: { p_actor: string; p_allocation: string }
        Returns: string
      }
      autospy_territory_sweep: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      autospy_v2_cache_get: {
        Args: { p_revision: string; p_vin: string }
        Returns: {
          build_code: string
          contract_ref: string
          decoder_revision: string
          expires_at: string
          option_codes: string[]
          provider: string
          verified_at: string
          version: string
          vin: string
        }[]
        SetofOptions: {
          from: "*"
          to: "autospy_v2_factory_cache"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      autospy_v2_cache_purge: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      autospy_v2_cache_put: {
        Args: {
          p_build: string
          p_options: string[]
          p_revision: string
          p_version: string
          p_vin: string
        }
        Returns: boolean
      }
      autospy_v2_claim_collection: {
        Args: {
          p_claim: string
          p_contract: string
          p_run_day: string
          p_watchlist: string
        }
        Returns: Json
      }
      autospy_v2_collection_scope: {
        Args: { p_contract: string }
        Returns: {
          dealer_id: string
          member_state: string
          provider_dealer_id: string
          rooftop_id: string
          tenant_id: string
          watchlist_id: string
        }[]
      }
      autospy_v2_competitor_capacity: {
        Args: { p_oem: string; p_rooftop: string; p_tenant: string }
        Returns: Json
      }
      autospy_v2_current_pricing_evidence: {
        Args: {
          p_contract: string
          p_dealer: string
          p_oem: string
          p_rooftop: string
          p_tenant: string
          p_watchlist: string
        }
        Returns: Json
      }
      autospy_v2_financial_snapshot: {
        Args: { p_month: string }
        Returns: Json
      }
      autospy_v2_oem_runtime_candidate: {
        Args: { p_contract: string; p_decoder: string; p_oem: string }
        Returns: Json
      }
      autospy_v2_persist_run: {
        Args: {
          p_contract: string
          p_dealer: string
          p_events: Json
          p_observations: Json
          p_run_key: string
          p_status: string
        }
        Returns: Json
      }
      autospy_v2_persist_scoped_run: {
        Args: {
          p_contract: string
          p_dealer: string
          p_events: Json
          p_observations: Json
          p_run_key: string
          p_status: string
          p_watchlist: string
        }
        Returns: Json
      }
      autospy_v2_previous_observations: {
        Args: { p_contract: string; p_dealer: string; p_watchlist: string }
        Returns: Json
      }
      autospy_v2_reserve: {
        Args: {
          p_cost: number
          p_operation: string
          p_request: string
          p_rooftop: string
          p_tenant: string
        }
        Returns: boolean
      }
      autospy_v2_reserve_inventory_page: {
        Args: {
          p_contract: string
          p_provider_ids: string[]
          p_request: string
          p_total: number
          p_watchlist: string
        }
        Returns: boolean
      }
      autospy_v2_reserve_shared: {
        Args: {
          p_operation: string
          p_request: string
          p_sponsors: Json
          p_total: number
        }
        Returns: boolean
      }
      autospy_watchlist_select_competitors: {
        Args: {
          p_actor: string
          p_dealer_ids: string[]
          p_expected_version: number
          p_oem: string
          p_rooftop: string
          p_settings: Json
          p_tenant: string
          p_watchlist: string
        }
        Returns: Json
      }
      autospy_zip_blocked: {
        Args: { p_oem: string; p_tenant: string; p_zip: string }
        Returns: boolean
      }
      backfill_oem_distribution_entitlements: {
        Args: { _limit?: number; _tenant_id: string }
        Returns: number
      }
      bootstrap_tenant: {
        Args: {
          _app_slug?: string
          _name: string
          _plan_tier?: string
          _slug: string
          _source?: string
        }
        Returns: string
      }
      bulk_feed_check_schedule: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      bulk_feed_commit_decision: { Args: { p_delivery: string }; Returns: Json }
      bulk_feed_mark_complete: {
        Args: {
          p_delivery: string
          p_evidence: string
          p_evidence_ref: string
          p_expected_parts?: number
          p_expected_rows?: number
        }
        Returns: Json
      }
      bulk_feed_open_exception: {
        Args: {
          p_delivery: string
          p_detail: string
          p_feed: string
          p_kind: string
          p_severity: string
        }
        Returns: undefined
      }
      bulk_feed_record_part: {
        Args: {
          p_data_as_of?: string
          p_delivery_key: string
          p_environment: string
          p_expected_checksum: string
          p_expected_parts: number
          p_feed: string
          p_part_no: number
          p_path: string
          p_schema_version?: string
          p_scope: string
          p_size: number
        }
        Returns: string
      }
      bulk_feed_request_replay: {
        Args: { p_delivery: string; p_reason: string }
        Returns: string
      }
      certify_safety_inspection: {
        Args: {
          p_inspection_id: string
          p_licensee_name: string
          p_result_initial: string
          p_signature_data: string
        }
        Returns: string
      }
      claim_description_job: {
        Args: {
          p_allow_completed?: boolean
          p_case_id: string
          p_idempotency_key: string
          p_job_type: string
          p_payload?: Json
          p_tenant_id: string
          p_vehicle_id: string
        }
        Returns: string
      }
      claim_listing_orchestration: {
        Args: { _listing_id: string }
        Returns: boolean
      }
      claim_oem_document_hosting: {
        Args: {
          _brand: string
          _document_kind: string
          _model: string
          _model_year?: number
          _source_url: string
          _store_id?: string
          _tenant_id: string
          _vehicle_listing_id?: string
          _vin: string
        }
        Returns: {
          already_stored_path: string
          decision: string
          event_id: string
        }[]
      }
      claim_platform: { Args: Record<PropertyKey, never>; Returns: Json }
      close_resolved_description_exceptions: {
        Args: { p_case_id: string; p_keep_types?: string[] }
        Returns: number
      }
      command_center_department: { Args: { p_state: string }; Returns: string }
      command_center_departments_for: {
        Args: { p_tenant: string }
        Returns: string[]
      }
      command_center_snapshot: { Args: { p_tenant: string }; Returns: Json }
      compliance_owner_eligible: {
        Args: { p_tenant_id: string; p_user_id: string }
        Returns: boolean
      }
      confirm_lot_label_replaced: { Args: { p_task_id: string }; Returns: Json }
      confirm_lot_label_replacement_print: {
        Args: {
          p_document_id: string
          p_fingerprint: string
          p_task_id: string
        }
        Returns: Json
      }
      create_draft_addendum: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: string
      }
      create_draft_buyers_guide: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: string
      }
      create_draft_get_ready: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: string
      }
      create_draft_safety_inspection: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: string
      }
      create_draft_window_sticker: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: string
      }
      current_tenant_id: { Args: Record<PropertyKey, never>; Returns: string }
      customer_group_inventory: {
        Args: {
          p_channel: string
          p_filters?: Json
          p_limit?: number
          p_offset?: number
          p_slug: string
        }
        Returns: Json
      }
      customer_group_inventory_interest: {
        Args: {
          p_channel: string
          p_email?: string
          p_inventory_id: string
          p_message?: string
          p_name: string
          p_phone?: string
          p_slug: string
        }
        Returns: Json
      }
      customer_group_inventory_vehicle: {
        Args: { p_channel: string; p_inventory_id: string; p_slug: string }
        Returns: Json
      }
      customer_origin_context: { Args: { p_slug: string }; Returns: Json }
      deal_item_electable: { Args: { p: Json }; Returns: boolean }
      deal_item_is_doc_fee: { Args: { p: Json }; Returns: boolean }
      deal_terms_for_addendum: {
        Args: {
          a: Omit<
            Database["public"]["Tables"]["addendums"]["Row"],
            Database["public"]["Tables"]["addendums"]["ComputedFields"]
          >
          p_overrides: Json
        }
        Returns: Json
      }
      decide_recon_estimate: {
        Args: {
          _action: string
          _approval_token: string
          _by?: string
          _channel?: string
        }
        Returns: Json
      }
      decide_recon_line: {
        Args: {
          _action: string
          _approval_token: string
          _by?: string
          _channel?: string
          _line_id: string
          _reason?: string
        }
        Returns: Json
      }
      decide_service_request: {
        Args: {
          p_decision: string
          p_line_decisions?: Json
          p_note?: string
          p_request_id: string
          p_spend_limit?: number
        }
        Returns: Json
      }
      declared_oem_brands: { Args: { _tenant_id: string }; Returns: string[] }
      derive_oem_franchise_brands: {
        Args: { _tenant_id: string }
        Returns: {
          brand: string
          latest_listed_at: string
          new_units: number
        }[]
      }
      description_generation_spend: {
        Args: { p_tenant_id: string }
        Returns: Json
      }
      description_publish_allowed: {
        Args: { p_case_id: string; p_version_id: string }
        Returns: Json
      }
      enqueue_description_config_change: {
        Args: { p_tenant_id: string }
        Returns: number
      }
      equipment_has_verified_proof: {
        Args: { _name: string; _ref: string; _vin: string }
        Returns: boolean
      }
      evidence_ledger_backfill: { Args: { p_tenant: string }; Returns: Json }
      evidence_place_legal_hold: {
        Args: { p_reason: string; p_tenant: string; p_vin: string }
        Returns: string
      }
      evidence_release_legal_hold: {
        Args: { p_hold_id: string; p_reason: string }
        Returns: undefined
      }
      evidence_retention_purge: {
        Args: { p_apply?: boolean; p_tenant: string }
        Returns: Json
      }
      evidence_row_on_hold: {
        Args: { p_tenant: string; p_vin: string }
        Returns: boolean
      }
      evidence_set_retention_years: {
        Args: { p_tenant: string; p_years: number }
        Returns: undefined
      }
      evidence_verify_ledger: { Args: { p_tenant: string }; Returns: Json }
      expire_overdue_equipment_proofs: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fi_approve_price_reconciliation: {
        Args: { p_reason: string; p_reconciliation_id: string }
        Returns: Json
      }
      fi_deal_blocking_reasons: {
        Args: { p_addendum_id: string }
        Returns: string[]
      }
      fi_deal_status: { Args: { p_addendum_id: string }; Returns: Json }
      fi_lease_payment: {
        Args: {
          p_cap: number
          p_money_factor: number
          p_months: number
          p_residual: number
        }
        Returns: Json
      }
      fi_loan_schedule: {
        Args: { p_apr: number; p_months: number; p_principal: number }
        Returns: Json
      }
      fi_price_blocks: { Args: { p_addendum_id: string }; Returns: Json }
      fi_reconciliation_blocking: {
        Args: { p_addendum_id: string }
        Returns: boolean
      }
      fi_record_cancellation: {
        Args: {
          p_addendum_id: string
          p_amount_cents: number
          p_item_id: string
          p_kind: string
          p_reason: string
        }
        Returns: string
      }
      fi_record_copy_delivery: {
        Args: {
          p_addendum_id: string
          p_destination_masked?: string
          p_document_sha256: string
          p_method: string
          p_signer_type: string
        }
        Returns: string
      }
      fi_record_finance_terms: {
        Args: {
          p_addendum_id: string
          p_assumptions?: string
          p_basis: string
          p_terms: Json
          p_transaction_type: string
        }
        Returns: Json
      }
      fi_record_oral_explanation: {
        Args: { p_addendum_id: string; p_language: string; p_note: string }
        Returns: string
      }
      fi_record_paper_signing: {
        Args: {
          p_addendum_id: string
          p_attestation: string
          p_reason: string
          p_scan_path: string
          p_scan_sha256: string
          p_selections: Json
          p_signed_at: string
          p_signer_name: string
          p_signer_type: string
        }
        Returns: string
      }
      fi_record_price_reconciliation: {
        Args: {
          p_addendum_id: string
          p_agreed_cents: number
          p_mandatory_charges?: Json
          p_reason?: string
        }
        Returns: Json
      }
      fi_round_half_up: { Args: { v: number }; Returns: number }
      fi_vin_deal_blocking_reasons: {
        Args: { p_tenant: string; p_vin: string }
        Returns: string[]
      }
      fi_vin_price_blocked: {
        Args: { p_tenant: string; p_vin: string }
        Returns: boolean
      }
      files_inventory_worker_prerequisites: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      files_inventory_worker_tick: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      filescom_record_event: {
        Args: {
          p_action: string
          p_destination: string
          p_digest: string
          p_event_at: string
          p_path: string
          p_size: number
        }
        Returns: Json
      }
      find_abandoned_signings: {
        Args: {
          _limit?: number
          _min_hours_since_open?: number
          _min_hours_since_retry?: number
        }
        Returns: {
          addendum_id: string
          customer_email: string
          dealer_name: string
          opened_at: string
          signing_token: string
          store_id: string
          tenant_id: string
          vehicle_vin: string
          vehicle_ymm: string
        }[]
      }
      flag_addendum_revision: {
        Args: { _addendum_id: string; _reason: string }
        Returns: undefined
      }
      get_addendum_by_token: {
        Args: { _token: string }
        Returns: {
          addendum_date: string
          buyers_guide_id: string
          cobuyer_name: string
          dealer_snapshot: Json
          financing_input: Json
          id: string
          initials: Json
          listing_slug: string
          optional_selections: Json
          price_overrides: Json
          price_verification_status: string
          price_verified: boolean
          products_snapshot: Json
          sb766_add_on_precontract: Json
          sb766_financing_disclosure: Json
          sb766_three_day_return_ack: boolean
          selling_price: number
          status: string
          vehicle_condition: string
          vehicle_price: number
          vehicle_state: string
          vehicle_vin: string
          vehicle_ymm: string
        }[]
      }
      get_crawl_advertised_prices_schedule: {
        Args: Record<PropertyKey, never>
        Returns: {
          active: boolean
          cron_expression: string
          last_run: string
        }[]
      }
      get_cron_job_status: {
        Args: { _jobname: string }
        Returns: {
          active: boolean
          jobname: string
          last_end: string
          last_message: string
          last_start: string
          last_status: string
          schedule: string
        }[]
      }
      get_current_vehicle_snapshot: {
        Args: { _vehicle_id: string }
        Returns: {
          content_checksum: string
          created_at: string
          has_unresolved_conflicts: boolean
          snapshot_id: string
          snapshot_json: Json
          snapshot_version: number
        }[]
      }
      get_deal_token: {
        Args: { _token: string }
        Returns: {
          content_hash: string | null
          created_at: string
          created_by: string | null
          customer_ip: string | null
          esign_consent: Json | null
          expires_at: string
          id: string
          revoked_at: string | null
          signed_at: string | null
          signed_payload: Json | null
          status: string
          tenant_id: string | null
          token: string
          updated_at: string
          user_agent: string | null
          vehicle_file_id: string
          vehicle_payload: NonNullable<Json>
        }[]
        SetofOptions: {
          from: "*"
          to: "deal_signing_tokens"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_dept_signoff_token: { Args: { _token: string }; Returns: Json }
      get_install_proofs_public: {
        Args: { _slug: string }
        Returns: {
          id: string
          installed_at: string
          installer_company: string
          photo_path: string
          product_name: string
        }[]
      }
      get_marketpass_branding: { Args: { _tenant_id: string }; Returns: Json }
      get_marketpass_branding_scopes: {
        Args: { _tenant_id: string }
        Returns: Json
      }
      get_or_create_install_token: {
        Args: { _store_id: string; _vin: string; _ymm?: string }
        Returns: string
      }
      get_pdi_for_token: { Args: { _token: string }; Returns: Json }
      get_published_document_asset: {
        Args: { _asset_type: string; _document_type: string; _slug: string }
        Returns: {
          checksum: string
          document_id: string
          document_version: number
          mime_type: string
          published_at: string
          storage_bucket: string
          storage_path: string
        }[]
      }
      get_published_documents_public: {
        Args: { p_slug: string }
        Returns: {
          document_type: string
          id: string
          online_url: string
          pdf_url: string
          png_url: string
          published_at: string
          template_id: string
          version: number
        }[]
      }
      get_ready_active_members: {
        Args: { p_named: Json; p_roles: string[]; p_tenant: string }
        Returns: string[]
      }
      get_ready_add_business_hours: {
        Args: { p_hours: number; p_policy: Json; p_start: string }
        Returns: string
      }
      get_ready_blocks_finalize: {
        Args: { _tenant_id: string; _vin: string }
        Returns: boolean
      }
      get_ready_business_seconds: {
        Args: { p_from: string; p_policy: Json; p_to: string }
        Returns: number
      }
      get_ready_can_act_on_task: {
        Args: {
          t: Omit<
            Database["public"]["Tables"]["get_ready_tasks"]["Row"],
            Database["public"]["Tables"]["get_ready_tasks"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      get_ready_can_admin_policy: {
        Args: { p_tenant: string }
        Returns: boolean
      }
      get_ready_compute_due: {
        Args: { p_kind: string; p_policy: Json; p_start: string }
        Returns: string
      }
      get_ready_day_window: {
        Args: { p_day: string; p_policy: Json }
        Returns: unknown
      }
      get_ready_department_manager_roles: {
        Args: { p_department: string }
        Returns: string[]
      }
      get_ready_department_roles: {
        Args: { p_department: string }
        Returns: string[]
      }
      get_ready_escalate_overdue: { Args: { p_apply?: boolean }; Returns: Json }
      get_ready_escalation_hours: {
        Args: { p_tenant: string }
        Returns: number
      }
      get_ready_hold_place: {
        Args: {
          p_expected_by: string
          p_kind: string
          p_reason: string
          p_task_id: string
        }
        Returns: Json
      }
      get_ready_hold_release: {
        Args: { p_note: string; p_task_id: string }
        Returns: Json
      }
      get_ready_installs_unverified: {
        Args: { p_tenant: string; p_vin: string }
        Returns: boolean
      }
      get_ready_manager_roles: {
        Args: { p_department: string }
        Returns: string[]
      }
      get_ready_nudge_payload: { Args: { p_tenant_id: string }; Returns: Json }
      get_ready_open_episode: {
        Args: { p_tenant: string; p_vin: string }
        Returns: Json
      }
      get_ready_pick_owner: {
        Args: { p_department: string; p_tenant: string }
        Returns: string
      }
      get_ready_policy: { Args: { p_tenant: string }; Returns: Json }
      get_ready_policy_get: { Args: { p_tenant: string }; Returns: Json }
      get_ready_policy_set: {
        Args: { p_policy: Json; p_tenant: string }
        Returns: Json
      }
      get_ready_reassign_task: {
        Args: { p_reason: string; p_task_id: string; p_user_id: string }
        Returns: Json
      }
      get_ready_release_hold_internal: {
        Args: { p_actor: string; p_note: string; p_task_id: string }
        Returns: undefined
      }
      get_ready_sla_hours: {
        Args: { p_department: string; p_tenant: string }
        Returns: number
      }
      get_ready_sync_approval: {
        Args: { p_request_id: string }
        Returns: undefined
      }
      get_ready_sync_tasks: {
        Args: { p_auto_assign?: boolean; p_record_id: string }
        Returns: number
      }
      get_ready_task_board: { Args: { p_tenant: string }; Returns: Json }
      get_ready_tasks_backfill: {
        Args: { p_apply?: boolean; p_tenant: string }
        Returns: Json
      }
      get_ready_template_items: {
        Args: { p_condition: string; p_department: string; p_tenant_id: string }
        Returns: Json
      }
      get_recall_task_for_token: { Args: { _token: string }; Returns: Json }
      get_recon_estimate: { Args: { _approval_token: string }; Returns: Json }
      get_recon_for_token: { Args: { _token: string }; Returns: Json }
      get_reengage_schedule: {
        Args: Record<PropertyKey, never>
        Returns: {
          active: boolean
          jobid: number
          schedule: string
        }[]
      }
      get_signing_documents: {
        Args: { _token: string }
        Returns: {
          approved_at: string
          created_at: string
          document_type: string
          id: string
          label_mode: string
          online_url: string
          pdf_url: string
          png_url: string
          published_at: string
          template_id: string
          template_version: number
          version: number
        }[]
      }
      get_signing_return_status: {
        Args: { _signing_token: string }
        Returns: {
          addendum_id: string
          dealer_snapshot: Json
          return_requested_at: string
          return_status: string
          return_window_closes_at: string
          signed_at: string
          signing_id: string
          store_id: string
          tenant_id: string
          vehicle_vin: string
          vehicle_ymm: string
        }[]
      }
      get_tenant_billing: {
        Args: { _tenant_id: string }
        Returns: {
          autocheck_dealer_id: string
          billing_email: string
          carfax_dealer_id: string
          id: string
          name: string
          primary_email: string
          stripe_customer_id: string
        }[]
      }
      get_tenant_billing_summary: {
        Args: { p_tenant_id: string }
        Returns: {
          activated_at: string
          app_slug: string
          expires_at: string
          plan_tier: string
          renewed_at: string
          status: string
          stripe_subscription_id: string
          stripe_subscription_item_id: string
        }[]
      }
      get_vehicle_file_by_deal_token: {
        Args: { _token: string }
        Returns: {
          aftermarket_installs: NonNullable<Json>
          archive_reason: string | null
          archived_at: string | null
          attached_documents: NonNullable<Json>
          available_accessories: NonNullable<Json>
          cobuyer_email: string
          cobuyer_name: string
          cobuyer_phone: string
          condition: string
          created_at: string
          created_by: string | null
          customer_email: string
          customer_info: NonNullable<Json>
          customer_name: string
          customer_phone: string
          deal_qr_token: string
          deal_status: string
          factory_equipment: NonNullable<Json>
          feed_source: string | null
          id: string
          make: string
          market_value: number
          mileage: number
          model: string
          msrp: number
          service_records: NonNullable<Json>
          signings: NonNullable<Json>
          sold_at: string | null
          stickers: NonNullable<Json>
          stock_number: string
          store_id: string | null
          tenant_id: string | null
          trim: string
          updated_at: string
          vin: string
          warranty_info: NonNullable<Json>
          year: string
        }[]
        SetofOptions: {
          from: "*"
          to: "vehicle_files"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_vehicle_listing_by_slug: {
        Args: { _slug: string }
        Returns: {
          advertised_price_before_doc: number | null
          archive_reason: string | null
          archived_at: string | null
          assigned_agent_id: string | null
          available_accessories: NonNullable<Json>
          blackbook: Json | null
          certification: Json | null
          closed_recall_count: number | null
          comparables: Json | null
          condition: string | null
          created_at: string
          created_by: string | null
          deal_processed_at: string | null
          dealer_discount: number | null
          dealer_snapshot: NonNullable<Json>
          default_locale: string
          description: string | null
          doc_fee: number | null
          documents: NonNullable<Json>
          enriched_at: string | null
          epa_checked_at: string | null
          epa_economy: Json | null
          factory_sticker_url: string | null
          features: NonNullable<Json>
          feed_source: string | null
          group_similar: NonNullable<Json>
          hero_image_url: string | null
          history_payload: Json | null
          history_report_url: string | null
          id: string
          in_service_date: string | null
          install_token: string
          inventory_record_id: string | null
          key_specs: NonNullable<Json>
          market_checked_at: string | null
          market_meta: Json | null
          market_payload: Json | null
          market_position: string | null
          market_value: number | null
          mc_attributes: NonNullable<Json>
          mc_raw: Json | null
          mileage: number | null
          nhtsa_safety: Json | null
          oem_sticker_checked_at: string | null
          oem_sticker_url: string | null
          open_recall_count: number | null
          orchestrated_at: string | null
          owning_store_id: string | null
          packet_modules: NonNullable<Json>
          passport_version: string
          payment_estimate: Json | null
          photo_count: number | null
          photos: NonNullable<Json>
          prep_status: Json | null
          price: number | null
          price_last_verified_at: string | null
          price_parse_notes: string | null
          price_parse_status: string | null
          price_recalculated_at: string | null
          price_source_url: string | null
          published_at: string | null
          recall_check: Json | null
          recall_checked_at: string | null
          recall_override_at: string | null
          recall_override_by: string | null
          recall_override_notes: string | null
          recall_payload: Json | null
          recall_status: string | null
          reconciled_into_listing_id: string | null
          reconciliation_operation_id: string | null
          retail_cash: number | null
          scrape_last_synced_at: string | null
          scrape_source_url: string | null
          service_records: NonNullable<Json>
          slug: string
          source_url: string | null
          status: string
          sticker_snapshot: NonNullable<Json>
          store_id: string
          suppressed_programs: NonNullable<Json>
          tenant_id: string | null
          title_verification: Json | null
          trim: string | null
          updated_at: string
          value_props: NonNullable<Json>
          vehicle_file_id: string | null
          videos: NonNullable<Json>
          view_count: number
          vin: string
          warranty_info: NonNullable<Json>
          website_price_term: string | null
          website_sale_price: number | null
          ymm: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "vehicle_listings"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_vehicle_ready: { Args: { _token: string }; Returns: Json }
      getready_delivery_claim: {
        Args: {
          p_attempt_id: string
          p_created_by?: string
          p_dept: string
          p_email: string
          p_recipient_label?: string
          p_recipient_ref?: string
          p_tenant_id: string
          p_vin: string
          p_work_order_id: string
        }
        Returns: Json
      }
      getready_delivery_finish: {
        Args: {
          p_delivery_id: string
          p_error?: string
          p_provider_status?: number
          p_sent: boolean
        }
        Returns: boolean
      }
      getready_upsert_addendum_line: {
        Args: { p_product_id: string; p_tenant_id: string; p_vin: string }
        Returns: string
      }
      group_inventory_core: {
        Args: {
          p_channel: string
          p_filters?: Json
          p_home_store_id: string
          p_limit?: number
          p_offset?: number
        }
        Returns: Json
      }
      group_inventory_visible: {
        Args: {
          p_channel: string
          p_home_store_id: string
          p_inventory_id: string
        }
        Returns: boolean
      }
      has_app_access: { Args: { _app_slug: string }; Returns: boolean }
      has_description_authority: {
        Args: { p_level?: string; p_tenant_id: string }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      increment_listing_view: { Args: { _slug: string }; Returns: undefined }
      init_description_case: {
        Args: { p_tenant_id: string; p_vehicle_id: string }
        Returns: string
      }
      install_token_catalog: {
        Args: { _install_token: string }
        Returns: {
          id: string
          name: string
        }[]
      }
      installs_block_finalize: {
        Args: { _tenant_id: string; _vin: string }
        Returns: boolean
      }
      instant_vin_admin_approve_pull: {
        Args: {
          p_minutes: number
          p_note?: string
          p_tenant_id: string
          p_vin: string
        }
        Returns: Json
      }
      instant_vin_admin_audit: {
        Args: {
          p_action: string
          p_details: Json
          p_entity_id: string
          p_entity_type: string
          p_store_id: string
          p_uid: string
        }
        Returns: undefined
      }
      instant_vin_admin_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      instant_vin_admin_reconcile: {
        Args: { p_apply?: boolean }
        Returns: Json
      }
      instant_vin_admin_revoke_approval: {
        Args: { p_approval_id: number; p_reason?: string }
        Returns: Json
      }
      instant_vin_admin_set_rooftop: {
        Args: { p_patch: Json; p_tenant_id: string }
        Returns: Json
      }
      instant_vin_admin_set_store: {
        Args: {
          p_autofilm_enabled: boolean
          p_daily_cap: number
          p_enabled: boolean
          p_monthly_cap: number
          p_note?: string
          p_store_id: string
          p_tenant_id: string
        }
        Returns: Json
      }
      instant_vin_admin_summary: { Args: { p_days?: number }; Returns: Json }
      instant_vin_admin_update: { Args: { p_patch: Json }; Returns: Json }
      instant_vin_authorize_pull: {
        Args: { p_tenant_id: string; p_via: string; p_vin: string }
        Returns: {
          authorized: boolean
          month_pulls: number
          monthly_pull_cap: number
          reason: string
        }[]
      }
      instant_vin_bounded_spend: {
        Args: {
          p_cap: number
          p_from: string
          p_tenant_id: string
          p_to: string
        }
        Returns: number
      }
      instant_vin_claim_decode: {
        Args: {
          p_actor_rep_id: string
          p_actor_rooftop_id: string
          p_confirm_repurchase: boolean
          p_request_id: string
          p_store_id?: string
          p_tenant_id: string
          p_via: string
          p_vin: string
        }
        Returns: {
          claim_id: number
          decision: string
          reason: string
          retry_after_ms: number
        }[]
      }
      instant_vin_claim_is_spend: {
        Args: { p_decision: string; p_status: string }
        Returns: boolean
      }
      instant_vin_require_platform_admin: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      instant_vin_settings_sanctioned: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      instant_vin_settle_claim: {
        Args: {
          p_claim_id: number
          p_http_status: number
          p_latency_ms: number
          p_outcome: string
          p_provider_event_id: number
        }
        Returns: boolean
      }
      instant_vin_spend: {
        Args: { p_from: string; p_to: string }
        Returns: {
          actor_rep_id: string
          at: string
          ledger: string
          requested_via: string
          tenant_id: string
        }[]
      }
      instant_vin_store_bounded_spend: {
        Args: {
          p_cap: number
          p_from: string
          p_store_id: string
          p_to: string
        }
        Returns: number
      }
      integration_apply_event: {
        Args: { p_inbox_id: string; p_plan: Json }
        Returns: Json
      }
      integration_claim_inbox: {
        Args: { p_lease_seconds?: number; p_limit: number }
        Returns: {
          adapter: string
          applied_at: string | null
          attempts: number
          claimed_until: string | null
          connection_id: string
          envelope: NonNullable<Json>
          event_id: string
          event_type: string
          id: string
          idempotency_key: string
          next_attempt_at: string
          outcome_code: string | null
          payload_checksum: string
          producer: string
          received_at: string
          requested_visibility: string
          schema_version: string
          source_record_id: string
          source_version: number
          status: string
          tenant_id: string
          vin: string | null
          visibility: string
        }[]
        SetofOptions: {
          from: "*"
          to: "integration_inbox"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      integration_connection_secrets: {
        Args: { p_connection_id: string }
        Returns: {
          key_id: string
          secret: string
        }[]
      }
      integration_delivery_allowed: {
        Args: { p_tenant: string }
        Returns: boolean
      }
      integration_fail_inbox: {
        Args: {
          p_dead: boolean
          p_delay_seconds: number
          p_error_code: string
          p_inbox_id: string
        }
        Returns: number
      }
      integration_key_secret: { Args: { p_key_id: string }; Returns: string }
      integration_quarantine: {
        Args: {
          p_reason: string
          r: Omit<
            Database["public"]["Tables"]["integration_inbox"]["Row"],
            Database["public"]["Tables"]["integration_inbox"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      integration_record_source_version: {
        Args: {
          p_connection_id: string
          p_source_record_id: string
          p_version: number
        }
        Returns: undefined
      }
      integration_replay_inbox: {
        Args: { p_ids: string[]; p_reason: string; p_tenant: string }
        Returns: number
      }
      integrity_evidence_counts: {
        Args: {
          _section: string
          _since: string
          _store: string
          _tenant: string
          _until: string
        }
        Returns: Json
      }
      inv_admin_decide_mapping: {
        Args: {
          p_acknowledge_identity?: boolean
          p_decision: string
          p_mapping_id: string
          p_note?: string
        }
        Returns: undefined
      }
      inv_admin_delivery_timeline: { Args: { p_limit?: number }; Returns: Json }
      inv_admin_enqueue_import: { Args: { p_path: string }; Returns: Json }
      inv_admin_overview: { Args: { p_group_id: string }; Returns: Json }
      inv_admin_preview_context: { Args: { p_store_id: string }; Returns: Json }
      inv_admin_preview_customer_inventory: {
        Args: { p_channel: string; p_filters?: Json; p_home_store_id: string }
        Returns: Json
      }
      inv_admin_preview_mapping: {
        Args: {
          p_run_id: string
          p_source_dealer_id: string
          p_store_id: string
        }
        Returns: Json
      }
      inv_admin_propose_mapping: {
        Args: {
          p_evidence: Json
          p_note?: string
          p_observed_identity: Json
          p_source_dealer_id: string
          p_store_id: string
        }
        Returns: string
      }
      inv_admin_provider_dashboard: {
        Args: { p_account_ref: string }
        Returns: Json
      }
      inv_admin_reset_vehicle_state: {
        Args: { p_account_ref: string; p_product_key: string; p_vin: string }
        Returns: undefined
      }
      inv_admin_resolve_bulk_exception: {
        Args: { p_id: number; p_resolution: string }
        Returns: undefined
      }
      inv_admin_resolve_conflict: {
        Args: { p_action: string; p_conflict_id: string; p_note?: string }
        Returns: undefined
      }
      inv_admin_resolve_held_snapshot: {
        Args: { p_action: string; p_reason: string; p_snapshot_id: string }
        Returns: Json
      }
      inv_admin_retry_job: { Args: { p_job_id: string }; Returns: Json }
      inv_admin_review_retirement: {
        Args: { p_action: string; p_inventory_id: string }
        Returns: undefined
      }
      inv_admin_revoke_sharing_rule: {
        Args: { p_note?: string; p_rule_id: string }
        Returns: undefined
      }
      inv_admin_save_ai_tool: {
        Args: {
          p_max_requests?: number
          p_staff_enabled: boolean
          p_tool_name: string
        }
        Returns: undefined
      }
      inv_admin_save_bulk_contract: { Args: { p: Json }; Returns: undefined }
      inv_admin_save_catalog_product: { Args: { p: Json }; Returns: undefined }
      inv_admin_save_enrichment_policy: {
        Args: { p: Json }
        Returns: undefined
      }
      inv_admin_save_provider_account: { Args: { p: Json }; Returns: undefined }
      inv_admin_save_sharing_rule: { Args: { p: Json }; Returns: string }
      inv_admin_save_store: { Args: { p: Json }; Returns: string }
      inv_admin_save_timing: { Args: { p: Json }; Returns: undefined }
      inv_admin_set_controls: {
        Args: {
          p_emergency_stop: boolean
          p_ingestion_paused: boolean
          p_reason: string
          p_reconcile_enabled: boolean
        }
        Returns: undefined
      }
      inv_admin_set_feed_completeness: {
        Args: { p: Json; p_reason: string; p_store_id: string }
        Returns: undefined
      }
      inv_admin_set_shrink_guard: {
        Args: { p_max_shrink_pct: number; p_reason: string; p_store_id: string }
        Returns: undefined
      }
      inv_admin_usage: { Args: { p_store_id: string }; Returns: Json }
      inv_admin_vehicle_provider_history: {
        Args: { p_vin: string }
        Returns: Json
      }
      inv_dedupe_apply: {
        Args: { p_idempotency_key: string; p_preview_id: string }
        Returns: Json
      }
      inv_dedupe_apply_internal: {
        Args: {
          p_actor: string
          p_batch_id: string
          p_idempotency_key: string
          p_preview_id: string
        }
        Returns: Json
      }
      inv_dedupe_approve: {
        Args: { p_plan_sha256: string; p_preview_id: string }
        Returns: Json
      }
      inv_dedupe_batch_create: {
        Args: { p_group_id: string; p_preview_ids: string[] }
        Returns: string
      }
      inv_dedupe_batch_progress: { Args: { p_batch_id: string }; Returns: Json }
      inv_dedupe_batch_resume: { Args: { p_batch_id: string }; Returns: Json }
      inv_dedupe_batch_step: { Args: { p_batch_id: string }; Returns: Json }
      inv_dedupe_build_plan: {
        Args: {
          p_group_id: string
          p_kind: string
          p_store_id?: string
          p_vin: string
        }
        Returns: Json
      }
      inv_dedupe_create_preview: {
        Args: { p_candidate_id: string }
        Returns: Json
      }
      inv_dedupe_dependencies: { Args: { p_listing_id: string }; Returns: Json }
      inv_dedupe_get_preview: { Args: { p_preview_id: string }; Returns: Json }
      inv_dedupe_listing_view: { Args: { p_listing_id: string }; Returns: Json }
      inv_dedupe_lock: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: undefined
      }
      inv_dedupe_norm_vin: { Args: { p: string }; Returns: string }
      inv_dedupe_overview: { Args: { p_group_id: string }; Returns: Json }
      inv_dedupe_policy_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      inv_dedupe_purge_check: { Args: { p_listing_id: string }; Returns: Json }
      inv_dedupe_recovery_plan: {
        Args: { p_operation_id: string }
        Returns: Json
      }
      inv_dedupe_resolve_listing: {
        Args: { p_listing_id: string }
        Returns: string
      }
      inv_dedupe_reveal_vin: {
        Args: { p_candidate_id: string }
        Returns: string
      }
      inv_dedupe_scan: { Args: { p_group_id: string }; Returns: Json }
      inv_dedupe_set_controls: { Args: { p: Json }; Returns: undefined }
      inv_dedupe_set_store_pause: {
        Args: { p_paused: boolean; p_reason: string; p_store_id: string }
        Returns: undefined
      }
      inv_dedupe_state: {
        Args: { p_inventory_id: string; p_listing_ids: string[] }
        Returns: Json
      }
      inv_dedupe_undo: {
        Args: {
          p_idempotency_key: string
          p_operation_id: string
          p_plan_sha256: string
        }
        Returns: Json
      }
      inv_dedupe_undo_plan: { Args: { p_operation_id: string }; Returns: Json }
      inv_dry_run_partition: {
        Args: { p_run_id: string; p_source_dealer_id: string }
        Returns: Json
      }
      inv_identity_compare: {
        Args: { p_observed: Json; p_store_id: string }
        Returns: Json
      }
      inv_norm_street: { Args: { t: string }; Returns: string }
      inv_norm_text: { Args: { t: string }; Returns: string }
      inv_require_platform_admin: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      inv_store_request_enrichment: {
        Args: { p_inventory_id: string; p_product: string }
        Returns: Json
      }
      inventory_apply_store_snapshot: {
        Args: { p_snapshot_id: string }
        Returns: Json
      }
      inventory_apply_store_snapshot_mode: {
        Args: { p_mode: string; p_snapshot_id: string }
        Returns: Json
      }
      inventory_feed_claim_job: {
        Args: { p_job_id: string; p_lock_seconds?: number }
        Returns: {
          attempts: number
          created_at: string
          event_id: string | null
          finished_at: string | null
          id: string
          kind: string
          last_error: string | null
          lock_token: string | null
          locked_until: string | null
          max_attempts: number
          next_attempt_at: string
          path: string
          provider: string
          requested_by: string | null
          result: Json | null
          run_id: string | null
          started_at: string | null
          status: string
          trigger: string
          version_key: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "inventory_feed_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      inventory_feed_claim_jobs: {
        Args: { p_limit?: number; p_lock_seconds?: number }
        Returns: {
          attempts: number
          created_at: string
          event_id: string | null
          finished_at: string | null
          id: string
          kind: string
          last_error: string | null
          lock_token: string | null
          locked_until: string | null
          max_attempts: number
          next_attempt_at: string
          path: string
          provider: string
          requested_by: string | null
          result: Json | null
          run_id: string | null
          started_at: string | null
          status: string
          trigger: string
          version_key: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "inventory_feed_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      inventory_feed_claim_version: {
        Args: {
          p_checksum: string
          p_job_id: string
          p_mtime: string
          p_path: string
          p_size: number
          p_version_key: string
        }
        Returns: Json
      }
      inventory_feed_enqueue: {
        Args: {
          p_event_id?: string
          p_path: string
          p_requested_by?: string
          p_trigger: string
        }
        Returns: Json
      }
      inventory_feed_finish_job: {
        Args: {
          p_error?: string
          p_job_id: string
          p_lock_token: string
          p_result?: Json
          p_retryable?: boolean
          p_run_id?: string
          p_status: string
          p_version_key?: string
        }
        Returns: string
      }
      inventory_group_view_access: {
        Args: { p_tenant_id: string }
        Returns: Json
      }
      inventory_group_view_rows: {
        Args: {
          p_limit?: number
          p_offset?: number
          p_store_ids: string[]
          p_tenant_id: string
        }
        Returns: Json
      }
      inventory_scope_report: { Args: { p_tenant_id: string }; Returns: Json }
      invite_tenant_member: {
        Args: { p_email: string; p_role: string; p_tenant_id: string }
        Returns: string
      }
      is_tenant_manager: {
        Args: { _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      is_used_condition: { Args: { p_condition: string }; Returns: boolean }
      issue_dept_signoff_token: {
        Args: {
          p_department: string
          p_purpose?: string
          p_tenant_id: string
          p_vin: string
        }
        Returns: string
      }
      issue_title_upload_token: {
        Args: { _tenant_id: string; _vin: string }
        Returns: string
      }
      issue_vehicle_ready_token: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: string
      }
      issue_vehicle_ready_token_service: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: string
      }
      k208_authority_configured: {
        Args: { p_tenant_id: string }
        Returns: boolean
      }
      k208_conduct_allowed: {
        Args: { p_tenant_id: string; p_user_id: string }
        Returns: boolean
      }
      k208_record_buyer_signature: {
        Args: {
          _buyer_name: string
          _buyer_signature_data: string
          _result_initial?: string
          _signing_token: string
        }
        Returns: Json
      }
      k208_signer_allowed: {
        Args: { p_tenant_id: string; p_user_id: string }
        Returns: boolean
      }
      lifecycle_bucket: { Args: { p_state: string }; Returns: string }
      list_tenant_members: {
        Args: { p_tenant_id: string }
        Returns: {
          accepted_at: string
          email: string
          id: string
          invited_email: string
          role: string
          user_id: string
        }[]
      }
      listings_with_stale_recalls: {
        Args: { p_limit?: number }
        Returns: {
          id: string
          published_at: string
          recall_checked_at: string
          slug: string
          status: string
          store_id: string
          tenant_id: string
          vin: string
          ymm: string
        }[]
      }
      log_equipment_status_change: {
        Args: {
          _actor: string
          _automatic: boolean
          _item_id: string
          _name: string
          _next_status: string
          _next_workflow: string
          _prev_status: string
          _prev_workflow: string
          _price: number
          _source: string
          _tenant: string
          _vin: string
        }
        Returns: undefined
      }
      log_qr_scan: {
        Args: {
          _browser?: string
          _device?: string
          _referrer?: string
          _token: string
          _ua?: string
        }
        Returns: string
      }
      lot_label_episode_active: {
        Args: { p_instance: string }
        Returns: boolean
      }
      lot_label_member: { Args: { p_tenant: string }; Returns: boolean }
      lot_label_print_role: { Args: { p_tenant: string }; Returns: boolean }
      mark_addendum_executed: {
        Args: { _addendum_id: string }
        Returns: undefined
      }
      mark_addendum_getready_dispatched: {
        Args: { _addendum_id: string }
        Returns: undefined
      }
      mark_description_stale: {
        Args: { p_case_id: string; p_reason?: string }
        Returns: boolean
      }
      mark_ready_for_signature: {
        Args: { _addendum_id: string; _version_label: string }
        Returns: undefined
      }
      mark_vehicle_retail_ready: {
        Args: { p_note?: string; p_vehicle_id: string }
        Returns: Json
      }
      market_complete_provider_call: {
        Args: {
          p_actual_cost?: number
          p_attempt_id: string
          p_failure_reason?: string
          p_status: string
        }
        Returns: undefined
      }
      market_reserve_provider_call: {
        Args: {
          p_fingerprint: string
          p_provider: string
          p_tenant_id: string
          p_ttl_seconds?: number
        }
        Returns: {
          attempt_id: string
          estimated_cost_usd: number
          month_budget_usd: number
          month_spent_usd: number
          outcome: string
        }[]
      }
      market_valuation_commit: {
        Args: { p_comparables: Json; p_valuation: Json }
        Returns: string
      }
      marketcheck_baseline_allows: {
        Args: { p_catalog_product: string; p_product: string }
        Returns: boolean
      }
      marketcheck_clear_scope: {
        Args: { _tenant_id: string }
        Returns: undefined
      }
      marketcheck_emergency_stop: { Args: { p_reason: string }; Returns: Json }
      marketcheck_is_syndication: {
        Args: { p_catalog_product: string; p_product: string }
        Returns: boolean
      }
      marketcheck_launch_activate: {
        Args: { p_confirm: string; p_plan_version: number }
        Returns: Json
      }
      marketcheck_launch_actor_is_admin: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      marketcheck_launch_approve_plan: {
        Args: { p_version: number }
        Returns: Json
      }
      marketcheck_launch_attest: {
        Args: {
          p_check_key: string
          p_detail?: Json
          p_evidence_ref: string
          p_status: string
          p_summary: string
        }
        Returns: Json
      }
      marketcheck_launch_cron_jobs: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      marketcheck_launch_cron_set: {
        Args: { p_active: boolean; p_jobname: string; p_schedule: string }
        Returns: boolean
      }
      marketcheck_launch_cron_state: {
        Args: { p_jobname: string }
        Returns: Json
      }
      marketcheck_launch_dispatch: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      marketcheck_launch_enqueue: {
        Args: { p_plan_version: number; p_store_id: string }
        Returns: number
      }
      marketcheck_launch_expand: {
        Args: { p_confirm: string; p_store_id: string }
        Returns: Json
      }
      marketcheck_launch_gate: {
        Args: {
          p_caller: string
          p_channel: string
          p_exclude_event?: number
          p_gate_version?: string
          p_product: string
          p_store_id: string
          p_tenant_id: string
          p_vin: string
        }
        Returns: Record<string, unknown>
      }
      marketcheck_launch_is_active_state: {
        Args: { p_state: string }
        Returns: boolean
      }
      marketcheck_launch_log: {
        Args: {
          p_action: string
          p_detail: Json
          p_from: string
          p_kind?: string
          p_plan: number
          p_result: string
          p_to: string
        }
        Returns: undefined
      }
      marketcheck_launch_pause: { Args: { p_reason: string }; Returns: Json }
      marketcheck_launch_readiness: {
        Args: { p_plan_version?: number }
        Returns: Json
      }
      marketcheck_launch_record_quota: {
        Args: {
          p_evidence: string
          p_limit: number
          p_remaining: number
          p_reset_at: string
          p_used: number
        }
        Returns: Json
      }
      marketcheck_launch_release_stop: {
        Args: { p_confirm: string }
        Returns: Json
      }
      marketcheck_launch_resume: { Args: { p_confirm: string }; Returns: Json }
      marketcheck_launch_rollback: {
        Args: { p_confirm: string }
        Returns: Json
      }
      marketcheck_launch_set_plan_usd_cap: {
        Args: { p_usd_cap: number; p_version: number }
        Returns: Json
      }
      marketcheck_launch_status: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      marketcheck_launch_stop_drill: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      marketcheck_launch_store_feed_clean: {
        Args: { p_max_age_hours: number; p_store_id: string }
        Returns: boolean
      }
      marketcheck_launch_store_identity_ok: {
        Args: { p_store_id: string }
        Returns: boolean
      }
      marketcheck_launch_transport: {
        Args: { p_body: Json; p_function: string }
        Returns: number
      }
      marketcheck_launch_transport_ready: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      marketcheck_launch_transport_result: {
        Args: { p_request_id: number }
        Returns: Json
      }
      marketcheck_launch_vin_stores: {
        Args: { p_vin: string }
        Returns: string[]
      }
      marketcheck_launch_workload_candidates: {
        Args: { p_limit: number; p_product: string; p_store_id: string }
        Returns: {
          priority: number
          tenant_id: string
          vehicle_id: string
          vin: string
        }[]
      }
      marketcheck_pin_scope: {
        Args: {
          _count: number
          _name: string
          _param: string
          _tenant_id: string
          _value: string
        }
        Returns: undefined
      }
      marketcheck_prune_inventory: {
        Args: { _live_vins: string[]; _tenant_id: string }
        Returns: Json
      }
      marketcheck_revive_listing: {
        Args: { _tenant_id: string; _vin: string }
        Returns: undefined
      }
      merge_dealer_settings: {
        Args: { _patch: Json; _tenant_id: string }
        Returns: boolean
      }
      merge_scraped_vdp: {
        Args: {
          _description: string
          _features: Json
          _key_specs: Json
          _mileage?: number
          _options?: Json
          _photos: Json
          _price?: number
          _source_url: string
          _vehicle_id: string
        }
        Returns: string
      }
      missing_expected_functions: {
        Args: { _expected: string[] }
        Returns: {
          missing_function: string
        }[]
      }
      missing_expected_objects: {
        Args: { _expected: string[] }
        Returns: {
          detail: string
          kind: string
          object_name: string
        }[]
      }
      money_cents: { Args: { v: Json }; Returns: number }
      mp_admin_activation_locked: { Args: { p_key: string }; Returns: boolean }
      mp_admin_artwork_approve: {
        Args: {
          p_asset: string
          p_digest: string
          p_evidence: string
          p_expected: number
          p_kind: string
          p_policy: string
          p_reason: string
          p_tenant: string
          p_valid_until: string
        }
        Returns: Json
      }
      mp_admin_artwork_check: {
        Args: {
          p_asset: string
          p_digest: string
          p_kind: string
          p_tenant: string
        }
        Returns: Record<string, unknown>
      }
      mp_admin_artwork_detail: {
        Args: { p_asset: string; p_kind: string }
        Returns: Json
      }
      mp_admin_artwork_item: {
        Args: { p_asset: string; p_kind: string }
        Returns: Json
      }
      mp_admin_artwork_library: {
        Args: { p_library_kind?: string; p_tenant?: string }
        Returns: Json
      }
      mp_admin_artwork_preview_grant_candidate: {
        Args: { p_user: string; p_version: string }
        Returns: {
          channel: string
          grant_revision: string
          profile: string
          role: string
          stay_id: string
          store_id: string
          tenant_id: string
          version_id: string
          vin: string
        }[]
      }
      mp_admin_artwork_record: {
        Args: {
          p_actor: string
          p_asset: string
          p_decision: string
          p_evidence: string
          p_expected: number
          p_kind: string
          p_policy: string
          p_tenant: string
          p_until: string
        }
        Returns: number
      }
      mp_admin_artwork_replace: {
        Args: {
          p_kind: string
          p_new: string
          p_new_digest: string
          p_new_expected: number
          p_old: string
          p_old_digest: string
          p_old_expected: number
          p_policy: string
          p_reason: string
          p_tenant: string
          p_valid_until: string
        }
        Returns: Json
      }
      mp_admin_artwork_revoke: {
        Args: {
          p_asset: string
          p_digest: string
          p_expected: number
          p_kind: string
          p_policy: string
          p_reason: string
          p_tenant: string
        }
        Returns: Json
      }
      mp_admin_artwork_rollback: {
        Args: {
          p_kind: string
          p_policy: string
          p_previous: string
          p_previous_digest: string
          p_previous_expected: number
          p_reason: string
          p_replacement: string
          p_replacement_expected: number
          p_tenant: string
          p_valid_until: string
        }
        Returns: Json
      }
      mp_admin_bind_composition:
        | {
            Args: {
              p_code: string
              p_device: string
              p_reason: string
              p_rendition: string
              p_tenant: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_code: string
              p_device: string
              p_reason: string
              p_rendition: string
              p_selection: Json
              p_tenant: string
            }
            Returns: Json
          }
      mp_admin_check_reason: { Args: { p_reason: string }; Returns: string }
      mp_admin_command_center: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      mp_admin_compositions: { Args: Record<PropertyKey, never>; Returns: Json }
      mp_admin_emergency_shutdown: {
        Args: {
          p_confirm: string
          p_engage: boolean
          p_expected_policy: number
          p_reason: string
        }
        Returns: Json
      }
      mp_admin_image_diagnostics: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      mp_admin_require_super: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      mp_admin_rooftop_climate: {
        Args: { p_store?: string; p_tenant?: string }
        Returns: {
          climate_revision: string
          climate_status: string
          country_code: string
          current_season: string
          evidence_source: string
          latitude: number
          longitude: number
          region: string
          revision: string
          signage_revision: string
          state_code: string
          store_id: string
          store_name: string
          tenant_id: string
          timezone: string
          verified_at: string
          verified_by: string
        }[]
      }
      mp_admin_rooftop_counts: {
        Args: { p_store: string; p_tenant: string }
        Returns: {
          active: number
          budget_rows: number
          covered: number
          delivering: number
          failed_jobs: number
          integrity: number
          pending: number
          quarantined: number
          rejected: number
          settled_cents: number
        }[]
      }
      mp_admin_rooftop_flag_keys: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      mp_admin_rooftop_flags: {
        Args: { p_store: string; p_tenant: string }
        Returns: Json
      }
      mp_admin_rooftops: { Args: Record<PropertyKey, never>; Returns: Json }
      mp_admin_set_camera_geometry: {
        Args: {
          p_expected: number
          p_geometry: Json
          p_profile: string
          p_reason: string
        }
        Returns: Json
      }
      mp_admin_set_composition_enabled: {
        Args: {
          p_code: string
          p_enabled: boolean
          p_expected: number
          p_reason: string
        }
        Returns: Json
      }
      mp_admin_set_platform_controls: {
        Args: { p_expected: number; p_flags: Json; p_reason: string }
        Returns: Json
      }
      mp_admin_set_platform_policy: {
        Args: { p_expected: number; p_policy: Json; p_reason: string }
        Returns: Json
      }
      mp_admin_set_rooftop_controls: {
        Args: {
          p_expected: number
          p_flags: Json
          p_platform_expected: number
          p_reason: string
          p_store: string
          p_tenant: string
        }
        Returns: Json
      }
      mp_admin_set_rooftop_families: {
        Args: {
          p_cinematic: boolean
          p_expected: number
          p_reason: string
          p_retail: boolean
          p_store: string
          p_tenant: string
        }
        Returns: Json
      }
      mp_admin_set_rooftop_privilege: {
        Args: {
          p_action: string
          p_expected: number
          p_reason: string
          p_store: string
          p_tenant: string
        }
        Returns: Json
      }
      mp_admin_zero_rooftop: {
        Args: { p_reason: string; p_store: string; p_tenant: string }
        Returns: undefined
      }
      mp_advance_snapshot: {
        Args: {
          p_media: string
          p_publication: string
          p_revision: number
          p_source: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_artwork_approval_state: {
        Args: {
          p_asset: string
          p_digest: string
          p_kind: string
          p_tenant: string
        }
        Returns: {
          decision_revision: number
          policy_revision: string
          reviewed_at: string
          reviewer_id: string
          state: string
          valid_until: string
        }[]
      }
      mp_artwork_asset: {
        Args: { p_asset: string; p_kind: string }
        Returns: {
          digest: string
          family: string
          library_kind: string
          scope_key: string
          tenant_id: string
        }[]
      }
      mp_artwork_exchange_authority: {
        Args: {
          p_app: string
          p_channel: string
          p_grant: string
          p_instance: string
          p_profile: string
          p_store: string
          p_tenant: string
          p_vin: string
        }
        Returns: {
          current: boolean
          custody_verified: boolean
          entitled: boolean
          expires_at: string
          grant_revision: string
          in_stock: boolean
          mapping_revision: string
          placement_authorized: boolean
          stay_id: string
          verified: boolean
        }[]
      }
      mp_artwork_exchange_climate_revision: {
        Args: { p_stay: string; p_store: string; p_tenant: string }
        Returns: string
      }
      mp_artwork_exchange_reference: {
        Args: {
          p_app: string
          p_channel: string
          p_grant: string
          p_instance: string
          p_profile: string
          p_store: string
          p_tenant: string
          p_vin: string
        }
        Returns: {
          authority_current: boolean
          authority_custody_verified: boolean
          authority_entitled: boolean
          authority_expires_at: string
          authority_grant_revision: string
          authority_in_stock: boolean
          authority_mapping_revision: string
          authority_placement_authorized: boolean
          authority_verified: boolean
          expected_appearance_sha: string
          expected_artwork_id: string
          expected_background_sha: string
          expected_byte_count: number
          expected_climate: string
          expected_composition_sha: string
          expected_condition: string
          expected_configuration_sha: string
          expected_custody_seq: string
          expected_expires_at: string
          expected_head: string
          expected_height: number
          expected_instance_id: string
          expected_media: string
          expected_mime: string
          expected_object_sha: string
          expected_platform: string
          expected_policy: string
          expected_preferences: string
          expected_profile: string
          expected_publication: string
          expected_rooftop: string
          expected_sign: string
          expected_snapshot: string
          expected_source: string
          expected_source_kind: string
          expected_source_sha: string
          expected_store_id: string
          expected_tenant_id: string
          expected_version_id: string
          expected_vin: string
          expected_width: number
          raw_appearance_sha: string
          raw_artwork_id: string
          raw_background_sha: string
          raw_byte_count: number
          raw_climate: string
          raw_composition_sha: string
          raw_condition: string
          raw_configuration_sha: string
          raw_custody_seq: string
          raw_expires_at: string
          raw_head: string
          raw_height: number
          raw_instance_id: string
          raw_media: string
          raw_mime: string
          raw_object_sha: string
          raw_platform: string
          raw_policy: string
          raw_preferences: string
          raw_profile: string
          raw_publication: string
          raw_rooftop: string
          raw_sign: string
          raw_snapshot: string
          raw_source: string
          raw_source_kind: string
          raw_source_sha: string
          raw_store_id: string
          raw_tenant_id: string
          raw_version_id: string
          raw_vin: string
          raw_width: number
        }[]
      }
      mp_authority_cap: { Args: Record<PropertyKey, never>; Returns: string }
      mp_cancel_undispatched_media_job: {
        Args: { p_job: string; p_store: string; p_tenant: string }
        Returns: boolean
      }
      mp_claim_artwork_exchange_nonce: {
        Args: { p_expires_ms: number; p_issuer: string; p_nonce: string }
        Returns: boolean
      }
      mp_claim_media_job: {
        Args: {
          p_job: string
          p_seconds: number
          p_store: string
          p_tenant: string
        }
        Returns: string
      }
      mp_claim_snapshot_work: {
        Args: { p_lease_seconds: number; p_limit: number }
        Returns: {
          claim_token: string
          custody_seq: number
          instance_id: string
          inv_condition: string
          inv_make: string
          inv_model: string
          inv_trim: string
          inv_year: number
          media_revision: string
          publication_revision: string
          ready: boolean
          reason: string
          revision: number
          seq: number
          snapshot_custody_seq: number
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          vin: string
        }[]
      }
      mp_climate_season: {
        Args: { p_at: string; p_region: string; p_timezone: string }
        Returns: string
      }
      mp_close_stay: {
        Args: { p_stay: string; p_store: string; p_tenant: string }
        Returns: boolean
      }
      mp_complete_local_media_candidate: {
        Args: {
          p_job: string
          p_lease: string
          p_object: string
          p_sha: string
          p_store: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_complete_snapshot_work: {
        Args: {
          p_done: boolean
          p_seq: number
          p_stay: string
          p_token: string
        }
        Returns: string
      }
      mp_composition_camera_fingerprint: {
        Args: { p_profile: string }
        Returns: string
      }
      mp_composition_catalog: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      mp_composition_resolve: {
        Args: {
          p_channel: string
          p_device: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: Json
      }
      mp_custody_seq: { Args: { p_instance: string }; Returns: number }
      mp_dealer_admin_member_candidate: {
        Args: { p_store: string; p_tenant: string; p_user: string }
        Returns: {
          member_revision: string
          role: string
          store_active: boolean
          store_subscribed: boolean
        }[]
      }
      mp_dealer_current_season: {
        Args: { p_store: string; p_tenant: string }
        Returns: {
          climate_revision: string
          local_date: string
          next_season: string
          next_season_starts: string
          region: string
          season: string
          store_id: string
          tenant_id: string
          timezone: string
          verified: boolean
        }[]
      }
      mp_dealer_image_studio: { Args: { p_store: string }; Returns: Json }
      mp_dealer_image_studio_history: {
        Args: { p_limit?: number; p_store: string }
        Returns: Json
      }
      mp_dealer_image_studio_save: {
        Args: {
          p_document: Json
          p_expected: number
          p_reason: string
          p_store: string
        }
        Returns: Json
      }
      mp_dealer_studio_access: {
        Args: { p_store: string }
        Returns: Record<string, unknown>
      }
      mp_dealer_studio_default_document: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      mp_dealer_studio_document: {
        Args: { p_store: string; p_tenant: string }
        Returns: Json
      }
      mp_dealer_studio_invalid: {
        Args: { p_field: string }
        Returns: undefined
      }
      mp_dealer_studio_limits: {
        Args: { p_store: string; p_tenant: string }
        Returns: Json
      }
      mp_dealer_studio_refuse: {
        Args: { p_field: string; p_message: string }
        Returns: undefined
      }
      mp_delivery_reviews_current: {
        Args: { p_policy: string; p_tenant: string; p_version: string }
        Returns: boolean
      }
      mp_effective_dealer_media_preferences: {
        Args: { p_store: string; p_tenant: string }
        Returns: Json
      }
      mp_enqueue_expiring: {
        Args: { p_within_seconds: number }
        Returns: number
      }
      mp_epoch_ms: { Args: { p: string }; Returns: number }
      mp_image_family_of: {
        Args: { p_catalog_family: string }
        Returns: string
      }
      mp_image_studio_projection_candidate: {
        Args: { p_store: string; p_user: string }
        Returns: Json
      }
      mp_invalidate_stays: {
        Args: { p_reason: string; p_stays: string[]; p_unpoint: boolean }
        Returns: number
      }
      mp_issue_artwork_placement_grant: {
        Args: {
          p_app: string
          p_channel: string
          p_expires: string
          p_reason: string
          p_store: string
          p_tenant: string
        }
        Returns: string
      }
      mp_issue_media_request_grant: {
        Args: {
          p_environment: string
          p_expires: string
          p_profile: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_version: string
        }
        Returns: string
      }
      mp_local_release_current_candidate: {
        Args: {
          p_job: string
          p_policy: string
          p_rendition: string
          p_review: string
          p_sha: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_lock_bound_media_job_candidate: {
        Args: { p_job: string; p_store: string; p_tenant: string }
        Returns: {
          actual_cost_cents: number | null
          attempt: number
          candidate_channel: string | null
          candidate_custody_seq: number | null
          candidate_source_kind: string | null
          created_at: string
          dispatch_key: string | null
          dispatched_at: string | null
          id: string
          identity_sha: string
          lease_token: string | null
          lease_until: string | null
          max_cost_cents: number
          media_revision: string
          operation: string
          period_start: string
          policy_revision: string
          provider_id: string | null
          publication_revision: string
          receipt_ref: string | null
          reservation_cents: number
          result_object_id: string | null
          result_sha: string | null
          settings_revision: string
          source_revision: string
          state: string
          stay_id: string
          store_id: string
          tenant_id: string
          trigger_kind: string
          vin: string
        }
        SetofOptions: {
          from: "*"
          to: "mp_media_jobs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      mp_lock_media_processing_context_candidate: {
        Args: {
          p_channel: string
          p_kind: string
          p_media: string
          p_operation: string
          p_publication: string
          p_settings: string
          p_source: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_trigger: string
        }
        Returns: number
      }
      mp_media_approval_current: {
        Args: {
          p_asset: string
          p_kind: string
          p_policy: string
          p_sha: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_media_billing_authority: {
        Args: { p_app: string; p_rooftop: string; p_tenant: string }
        Returns: {
          app: string
          authority: string
          current: boolean
          current_period_end_ms: number
          grant_expires_ms: number
          product_ids: string[]
          rooftop_active: boolean
          rooftop_grant_revision: string
          rooftop_id: string
          status: string
          subscription_revision: string
          tenant_active: boolean
          tenant_id: string
          verified: boolean
        }[]
      }
      mp_media_billing_mapping: {
        Args: {
          p_channel: string
          p_profile: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_version: string
        }
        Returns: {
          current: boolean
          expires_ms: number
          mapping_revision: string
          upstream_rooftop_id: string
          upstream_tenant_id: string
          verified: boolean
        }[]
      }
      mp_media_control_context_candidate: {
        Args: {
          p_channel: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: {
          allow_actual: boolean
          allow_delivery: boolean
          allow_factory: boolean
          allow_paid_policy: boolean
          allow_prepare: boolean
          allow_representative: boolean
          allow_seasonal: boolean
          condition: string
          settings_revision: string
        }[]
      }
      mp_media_controlled_head_candidate: {
        Args: {
          p_channel: string
          p_policy: string
          p_profile: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: {
          eligible_until: string
          head_revision: number
          object_sha: string
          rendition_id: string
          settings_revision: string
          version_id: string
        }[]
      }
      mp_media_delivery_evidence: {
        Args: {
          p_channel: string
          p_profile: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_version: string
        }
        Returns: {
          appearance_verified: boolean
          background_sha: string
          configuration_sha: string
          current: boolean
          custody_seq: string
          evidence_revision: string
          expires_ms: number
          master_source_sha: string
          media_revision: string
          placement_approved: boolean
          policy_revision: string
          publication_revision: string
          region_verified: boolean
          settings_revision: string
          snapshot_revision: string
          snapshot_sha: string
          source_kind: string
          source_revision: string
          verified: boolean
        }[]
      }
      mp_media_head_lifecycle_candidate: {
        Args: {
          p_channel: string
          p_policy: string
          p_profile: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: {
          eligible_until: string
          head_revision: number
          object_sha: string
          rendition_id: string
          version_id: string
        }[]
      }
      mp_media_head_servable: {
        Args: {
          p_channel: string
          p_policy: string
          p_profile: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: {
          eligible_until: string
          head_revision: number
          object_sha: string
          rendition_id: string
          settings_revision: string
          version_id: string
        }[]
      }
      mp_media_request_grant_current: {
        Args: {
          p_access_revision: string
          p_audience: string
          p_channel: string
          p_environment: string
          p_grant: string
          p_issuer: string
          p_profile: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_version: string
        }
        Returns: {
          access_revision: string
          audience: string
          channel: string
          current: boolean
          environment: string
          expires_ms: number
          grant_id: string
          issuer: string
          profile: string
          stay_id: string
          store_id: string
          tenant_id: string
          verified: boolean
          version_id: string
        }[]
      }
      mp_open_stay: {
        Args: {
          p_episode: string
          p_instance: string
          p_inventory: string
          p_store: string
          p_tenant: string
        }
        Returns: string
      }
      mp_platform_media_diagnostics_candidate: {
        Args: { p_tenant: string }
        Returns: Json
      }
      mp_private_rendition_lookup_candidate: {
        Args: {
          p_background_sha: string
          p_channel: string
          p_configuration_sha: string
          p_kind: string
          p_master_source_sha: string
          p_policy: string
          p_profile: string
          p_settings: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_version: string
        }
        Returns: {
          byte_count: number
          channel: string
          custody_seq: number
          eligible_until: string
          head_revision: number
          height: number
          media_revision: string
          mime_type: string
          object_sha: string
          policy_revision: string
          profile: string
          publication_revision: string
          rendition_id: string
          settings_revision: string
          snapshot_revision: number
          snapshot_sha: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          version_id: string
          width: number
        }[]
      }
      mp_private_rendition_lookup_service: {
        Args: {
          p_background_sha: string
          p_channel: string
          p_configuration_sha: string
          p_kind: string
          p_master_source_sha: string
          p_policy: string
          p_profile: string
          p_settings: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_version: string
        }
        Returns: {
          byte_count: number
          channel: string
          custody_seq: number
          eligible_until: string
          head_revision: number
          height: number
          media_revision: string
          mime_type: string
          object_sha: string
          policy_revision: string
          profile: string
          publication_revision: string
          rendition_id: string
          settings_revision: string
          snapshot_revision: number
          snapshot_sha: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          version_id: string
          width: number
        }[]
      }
      mp_publish_snapshot: {
        Args: {
          p_body: Json
          p_expires: string
          p_media: string
          p_publication: string
          p_revision: number
          p_source: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: string
      }
      mp_purge_artwork_exchange_nonces: {
        Args: { p_limit: number }
        Returns: number
      }
      mp_read_current_snapshot: {
        Args: { p_store: string; p_tenant: string; p_vin: string }
        Returns: {
          body: Json
          expires_at: string
          instance_id: string
          media_revision: string
          publication_revision: string
          revision: number
          sha: string
          source_revision: string
          stay_id: string
        }[]
      }
      mp_read_rooftop_snapshot: {
        Args: { p_rooftop: string; p_vin: string }
        Returns: {
          body: Json
          expires_at: string
          instance_id: string
          revision: number
          sha: string
          stay_id: string
          store_id: string
          tenant_id: string
        }[]
      }
      mp_read_snapshot: {
        Args: {
          p_media: string
          p_publication: string
          p_revision: number
          p_source: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: {
          body: Json
          expires_at: string
          sha: string
        }[]
      }
      mp_record_media_review: {
        Args: {
          p_asset: string
          p_decision: string
          p_evidence: string
          p_expected_revision: number
          p_kind: string
          p_policy: string
          p_reviewer: string
          p_rights_until: string
          p_tenant: string
        }
        Returns: number
      }
      mp_recover_media_lease: {
        Args: { p_job: string; p_store: string; p_tenant: string }
        Returns: string
      }
      mp_register_verified_media_candidate: {
        Args: {
          p_bytes: number
          p_height: number
          p_mime: string
          p_sha: string
          p_tenant: string
          p_width: number
        }
        Returns: string
      }
      mp_release_local_rendition_candidate: {
        Args: {
          p_configuration_sha: string
          p_evidence_ref: string
          p_evidence_sha: string
          p_job: string
          p_reason: string
          p_rendition: string
          p_review: string
          p_store: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_rendition_approvals_current: {
        Args: { p_policy: string; p_rendition: string; p_tenant: string }
        Returns: boolean
      }
      mp_rendition_is_historical: {
        Args: { p_rendition: string }
        Returns: boolean
      }
      mp_reserve_controlled_media_job_candidate: {
        Args: {
          p_channel: string
          p_cost: number
          p_identity: string
          p_kind: string
          p_media: string
          p_operation: string
          p_period: string
          p_policy: string
          p_publication: string
          p_settings: string
          p_source: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_trigger: string
        }
        Returns: string
      }
      mp_reserve_media_job: {
        Args: {
          p_cost: number
          p_identity: string
          p_media: string
          p_operation: string
          p_period: string
          p_policy: string
          p_publication: string
          p_settings: string
          p_source: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_trigger: string
        }
        Returns: string
      }
      mp_revoke_media_request_grant: {
        Args: { p_expected: number; p_grant: string }
        Returns: number
      }
      mp_rooftop_allowed_channels: {
        Args: { p_store: string; p_tenant: string }
        Returns: string[]
      }
      mp_rooftop_background_season_permitted: {
        Args: {
          p_at: string
          p_season: string
          p_store: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_rooftop_climate_revision: {
        Args: { p_at: string; p_store: string; p_tenant: string }
        Returns: string
      }
      mp_servable_snapshots: {
        Args: Record<PropertyKey, never>
        Returns: {
          body: Json
          expires_at: string
          instance_id: string
          media_revision: string
          publication_revision: string
          revision: number
          sha: string
          source_revision: string
          stay_id: string
          store_id: string
          tenant_id: string
          vin: string
        }[]
      }
      mp_set_artwork_placement_grant_status: {
        Args: {
          p_expected_revision: number
          p_grant: string
          p_reason: string
          p_status: string
        }
        Returns: number
      }
      mp_set_dealer_media_preferences_candidate: {
        Args: {
          p_channels: string[]
          p_cpo: string
          p_expected: number
          p_new: string
          p_platform_revision: number
          p_reason: string
          p_rooftop_revision: number
          p_season: string
          p_store: string
          p_tenant: string
          p_used: string
        }
        Returns: Json
      }
      mp_set_platform_media_controls_candidate: {
        Args: { p_expected: number; p_flags: Json; p_reason: string }
        Returns: Json
      }
      mp_set_rooftop_climate: {
        Args: {
          p_country: string
          p_evidence_source: string
          p_expected: number
          p_latitude: number
          p_longitude: number
          p_reason: string
          p_region: string
          p_signage_revision: number
          p_state: string
          p_store: string
          p_tenant: string
          p_timezone: string
        }
        Returns: Json
      }
      mp_set_rooftop_media_controls_candidate: {
        Args: {
          p_expected: number
          p_flags: Json
          p_platform_expected: number
          p_reason: string
          p_store: string
          p_tenant: string
        }
        Returns: Json
      }
      mp_set_rooftop_store: {
        Args: {
          p_enabled: boolean
          p_rooftop: string
          p_store: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_set_snapshot_controls: {
        Args: { p_producing_paused: boolean; p_serving_paused: boolean }
        Returns: boolean
      }
      mp_settle_media_job: {
        Args: {
          p_actual: number
          p_dispatch: string
          p_job: string
          p_object: string
          p_receipt: string
          p_sha: string
          p_store: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_shared_hero_channel_candidate: {
        Args: {
          p_body: Json
          p_channel: string
          p_marketpass_enabled: boolean
          p_marketpass_settings: string
          p_policy: string
          p_profile: string
          p_room_enabled: boolean
          p_room_settings: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_trusted_origin: string
          p_verified_configuration: string
        }
        Returns: boolean
      }
      mp_snapshot_hero_reference_candidate: {
        Args: {
          p_body: Json
          p_channel: string
          p_policy: string
          p_profile: string
          p_stay: string
          p_store: string
          p_tenant: string
          p_trusted_origin: string
          p_verified_configuration: string
        }
        Returns: boolean
      }
      mp_stage_media_assignment: {
        Args: {
          p_action: string
          p_actor: string
          p_channel: string
          p_expected_head: number
          p_expected_snapshot: number
          p_media: string
          p_policy: string
          p_profile: string
          p_publication: string
          p_reason: string
          p_rendition: string
          p_rollback_version: string
          p_settings: string
          p_source: string
          p_stay: string
          p_store: string
          p_tenant: string
        }
        Returns: string
      }
      mp_stage_media_dispatch: {
        Args: {
          p_job: string
          p_key: string
          p_lease: string
          p_provider: string
          p_store: string
          p_tenant: string
        }
        Returns: boolean
      }
      mp_sync_open_stays: { Args: { p_limit: number }; Returns: number }
      next_description_reconcile_batch: {
        Args: { p_limit?: number; p_sweep_start?: string; p_tenant_id?: string }
        Returns: {
          case_id: string
          reason: string
          tenant_id: string
          vehicle_id: string
          vin: string
        }[]
      }
      next_enrich_batch: {
        Args: {
          p_limit: number
          p_min_age_hours?: number
          p_recall_retry_days?: number
          p_sweep_start: string
        }
        Returns: {
          tenant_id: string
          vin: string
        }[]
      }
      oem_distribution_for_vehicle: {
        Args: { _document_kind: string; _tenant_id: string; _vin: string }
        Returns: string
      }
      oem_doc_key_from_ymm: {
        Args: { _ymm: string }
        Returns: {
          make: string
          model: string
          year: number
        }[]
      }
      oem_franchise_min_new_units: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      oem_make_from_ymm: { Args: { _ymm: string }; Returns: string }
      open_lot_label_replacement: {
        Args: {
          p_fingerprint: string
          p_reason: string
          p_target_version: number
          p_vehicle_id: string
        }
        Returns: Json
      }
      operating_metrics: { Args: { p_tenant_id: string }; Returns: Json }
      override_addendum_price: {
        Args: { _addendum_id: string; _reason: string }
        Returns: undefined
      }
      payment_estimator_config_errors: {
        Args: { _config: Json }
        Returns: string[]
      }
      payment_estimator_num: { Args: { v: Json }; Returns: number }
      platform_vehicle_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          active_vehicles: number
          tenant_id: string
        }[]
      }
      provider_call_admit: {
        Args: {
          p_caller: string
          p_essential?: boolean
          p_estimated_cost_usd?: number
          p_product: string
          p_provider: string
          p_tenant_id?: string
          p_vin?: string
        }
        Returns: {
          admitted: boolean
          event_id: number
          month_calls: number
          monthly_call_cap: number
          reason: string
          reserve_for_essential: number
        }[]
      }
      provider_call_admit_core: {
        Args: {
          p_caller: string
          p_essential?: boolean
          p_estimated_cost_usd?: number
          p_product: string
          p_provider: string
          p_tenant_id?: string
          p_vin?: string
        }
        Returns: {
          admitted: boolean
          event_id: number
          month_calls: number
          monthly_call_cap: number
          reason: string
          reserve_for_essential: number
        }[]
      }
      provider_call_admit_refuse: {
        Args: {
          p_caller: string
          p_cost: number
          p_essential: boolean
          p_product: string
          p_provider: string
          p_reason: string
          p_tenant_id: string
          p_vin: string
        }
        Returns: {
          admitted: boolean
          event_id: number
          month_calls: number
          monthly_call_cap: number
          reason: string
          reserve_for_essential: number
        }[]
      }
      provider_call_admit_v2: {
        Args: {
          p_caller: string
          p_catalog_product?: string
          p_essential?: boolean
          p_estimated_cost_usd?: number
          p_gate_version: string
          p_product: string
          p_provider: string
          p_store_id?: string
          p_tenant_id?: string
          p_vin?: string
        }
        Returns: {
          admitted: boolean
          event_id: number
          month_calls: number
          monthly_call_cap: number
          reason: string
          reserve_for_essential: number
        }[]
      }
      provider_call_month: {
        Args: { p_provider?: string }
        Returns: {
          calls: number
          denied: number
          last_call: string
          product: string
          refused: number
        }[]
      }
      provider_call_record: {
        Args: {
          p_event_id: number
          p_http_status: number
          p_note?: string
          p_outcome: string
        }
        Returns: undefined
      }
      provider_local_usage: {
        Args: { p_account_ref: string }
        Returns: Record<string, unknown>
      }
      provider_period: {
        Args: { p_account_ref: string }
        Returns: Record<string, unknown>
      }
      provider_reconcile_account: {
        Args: {
          p_account_ref: string
          p_limit: number
          p_remaining: number
          p_reset_at: string
          p_used: number
        }
        Returns: Json
      }
      provider_record_avoided: {
        Args: {
          p_account_ref: string
          p_caller: string
          p_kind: string
          p_product_key: string
          p_store_id: string
          p_vin: string
        }
        Returns: undefined
      }
      provider_reserve: {
        Args: {
          p_account_ref: string
          p_caller: string
          p_context?: Json
          p_dedupe_key?: string
          p_estimated_cost_usd?: number
          p_free_refresh?: boolean
          p_priority: number
          p_product_key: string
          p_provider_event_id?: number
          p_reason: string
          p_store_id?: string
          p_tenant_id?: string
          p_ttl_seconds?: number
          p_vin?: string
        }
        Returns: Json
      }
      provider_settle: {
        Args: {
          p_actual_cost_usd?: number
          p_confidence?: number
          p_confidence_scale?: string
          p_data_delivery_date?: string
          p_detail?: string
          p_headers?: Json
          p_http_status?: number
          p_outcome: string
          p_partial_fields?: string[]
          p_request_id: string
          p_vehicle_state?: string
        }
        Returns: string
      }
      provider_settle_event: {
        Args: {
          p_event_id: number
          p_headers?: Json
          p_http_status?: number
          p_outcome: string
        }
        Returns: string
      }
      publish_description_internal: {
        Args: {
          p_case_id: string
          p_expected_lock_version: number
          p_version_id: string
        }
        Returns: Json
      }
      raise_description_exception: {
        Args: {
          p_blocking: boolean
          p_case_id: string
          p_channel?: string
          p_details?: Json
          p_field_key?: string
          p_severity: string
          p_summary: string
          p_tenant_id: string
          p_title: string
          p_type: string
          p_vehicle_id: string
        }
        Returns: string
      }
      rbac_is_tenant_admin: { Args: { p_tenant_id: string }; Returns: boolean }
      recalc_tenant_doc_fee: { Args: { p_tenant_id: string }; Returns: number }
      recall_is_do_not_drive: { Args: { p: Json }; Returns: boolean }
      recall_payload_signature: { Args: { p: Json }; Returns: string }
      recompute_delivery_clearance: {
        Args: { p_tenant_id: string; p_vin: string }
        Returns: Json
      }
      recompute_vehicle_lifecycle: {
        Args: { p_tenant_id: string; p_vehicle_id: string }
        Returns: string
      }
      recon_caller_role: { Args: { _tenant: string }; Returns: string }
      recon_confirm_lines_done: {
        Args: { _by: string; _line_ids: Json; _notes?: string; _token: string }
        Returns: Json
      }
      recon_decide_member: {
        Args: {
          _action: string
          _by?: string
          _estimate_id: string
          _line_id: string
          _reason?: string
        }
        Returns: Json
      }
      recon_post_message: {
        Args: { _body: string; _by?: string; _estimate_id: string }
        Returns: Json
      }
      recon_recompute_estimate: {
        Args: { _estimate_id: string }
        Returns: undefined
      }
      recon_send_to_service: {
        Args: { _by?: string; _estimate_id: string }
        Returns: Json
      }
      recon_submit_member: {
        Args: {
          _by: string
          _lines: Json
          _notes: string
          _vin: string
          _ymm: string
        }
        Returns: Json
      }
      record_addendum_event: {
        Args: {
          _channel?: string
          _details?: Json
          _event: string
          _signing_token: string
        }
        Returns: undefined
      }
      record_advertised_price_crawl_attempt: {
        Args: {
          _detail?: string
          _http_status?: number
          _outcome: string
          _render_status?: number
          _source_label: string
          _source_url: string
          _tenant_id: string
          _vin: string
        }
        Returns: undefined
      }
      record_customer_signing: {
        Args: {
          _acknowledgments: Json
          _canonical_payload: Json
          _content_hash: string
          _delivery_mileage: number
          _esign_consent: Json
          _ip_address: string
          _price_overrides: Json
          _signature_data: string
          _signature_type: string
          _signer_email: string
          _signer_name: string
          _signer_phone: string
          _signer_type: string
          _signing_location: Json
          _signing_token: string
          _user_agent: string
        }
        Returns: string
      }
      record_description_output_use: {
        Args: {
          p_action: string
          p_channel: string
          p_destination?: string
          p_version_id: string
        }
        Returns: Json
      }
      record_evidence_receipt: {
        Args: {
          _chain_root: string
          _manifest: Json
          _packet_version?: string
          _vin: string
        }
        Returns: string
      }
      record_getready_install_proof: {
        Args: {
          _installer_name: string
          _photo_path: string
          _product_id: string
          _product_name: string
          _record_id: string
          _signature_data: string
          _signature_type: string
        }
        Returns: string
      }
      record_ingest_step: {
        Args: {
          p_detail?: Json
          p_reason: string
          p_status: string
          p_step: string
          p_tenant_id: string
          p_vehicle_id?: string
          p_vin: string
        }
        Returns: undefined
      }
      record_install_proof:
        | {
            Args: {
              _install_token: string
              _installed_at: string
              _installer_company: string
              _installer_name: string
              _notes?: string
              _photo_path: string
              _product_id: string
              _product_name: string
            }
            Returns: string
          }
        | {
            Args: {
              _install_token: string
              _installed_at: string
              _installer_company: string
              _installer_ip: string
              _installer_name: string
              _installer_signature_data: string
              _installer_signature_type: string
              _notes: string
              _photo_path: string
              _product_id: string
              _product_name: string
            }
            Returns: string
          }
      record_intake_sweep_exception: {
        Args: {
          p_error: string
          p_stage: string
          p_tenant_id: string
          p_vin: string
        }
        Returns: undefined
      }
      record_oem_distribution: {
        Args: {
          _brand: string
          _document_kind: string
          _source_url?: string
          _store_id?: string
          _stored_path?: string
          _tenant_id: string
          _vehicle_listing_id?: string
          _vin: string
        }
        Returns: {
          decision: string
          event_id: string
        }[]
      }
      record_oem_document_copy_attempt: {
        Args: {
          _brand: string
          _detail?: string
          _document_kind: string
          _model: string
          _model_year: number
          _outcome: string
          _source_url?: string
          _tenant_id: string
        }
        Returns: number
      }
      record_packet_backfill_attempt: {
        Args: {
          _detail?: string
          _kind: string
          _make: string
          _model: string
          _outcome: string
          _year: number
        }
        Returns: number
      }
      record_passport_engagement: {
        Args: {
          _modules: Json
          _request_key?: string
          _session: string
          _slug: string
        }
        Returns: Json
      }
      record_provider_payload_shape: {
        Args: {
          _dependency_types: Json
          _endpoint: string
          _findings: Json
          _key_names: string[]
          _parse_failed: boolean
          _provider: string
          _sample_vin: string
          _shape_hash: string
        }
        Returns: {
          is_new: boolean
          prior_keys: string[]
        }[]
      }
      record_signing_event: {
        Args: { _details?: Json; _event: string; _signing_token: string }
        Returns: undefined
      }
      record_signing_reengagement: {
        Args: { _addendum_id: string; _channel?: string; _details?: Json }
        Returns: undefined
      }
      record_vehicle_handover: {
        Args: { p_addendum_id: string; p_receipt_ref: string }
        Returns: Json
      }
      release_service_lock: { Args: { _key: string }; Returns: undefined }
      remove_tenant_member: {
        Args: { p_member_id: string }
        Returns: undefined
      }
      remove_vehicle_document: {
        Args: {
          _name: string
          _type: string
          _url: string
          _vehicle_id: string
        }
        Returns: Json
      }
      request_client_ip: {
        Args: Record<PropertyKey, never>
        Returns: {
          ip: string
          source: string
        }[]
      }
      request_observed_ip: { Args: Record<PropertyKey, never>; Returns: string }
      request_return: {
        Args: { _reason?: string; _signing_token: string }
        Returns: Json
      }
      request_signing_link_resend: {
        Args: { _contact: string; _origin?: string; _vin: string }
        Returns: Json
      }
      resolve_description_conflict: {
        Args: {
          p_case_id: string
          p_decision: string
          p_exception_id: string
          p_field_key: string
          p_reason?: string
          p_value?: string
        }
        Returns: Json
      }
      resolve_return: {
        Args: {
          _mileage?: number
          _outcome: string
          _reason?: string
          _restocking?: number
          _signing_id: string
        }
        Returns: undefined
      }
      resolve_vin_checkin: { Args: { p_vin: string }; Returns: Json }
      respond_service_clarification: {
        Args: { p_request_id: string; p_response: string }
        Returns: Json
      }
      restore_verified_equipment: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      review_install_proof: {
        Args: { p_decision: string; p_proof_id: string; p_reason?: string }
        Returns: Json
      }
      run_equipment_proof_sweep: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      save_description_channel_policy: {
        Args: {
          p_active?: boolean
          p_channel: string
          p_policy: Json
          p_reason?: string
          p_tenant_id: string
        }
        Returns: Json
      }
      save_description_channel_version: {
        Args: {
          p_case_id: string
          p_channel: string
          p_content: string
          p_meta_description?: string
          p_reason?: string
          p_seo_title?: string
        }
        Returns: Json
      }
      save_description_generation_budget: {
        Args: { p_budget: Json; p_tenant_id: string }
        Returns: Json
      }
      save_description_manual_version: {
        Args: { p_case_id: string; p_content: string; p_reason?: string }
        Returns: Json
      }
      save_description_settings: {
        Args: { p_settings: Json; p_tenant_id: string }
        Returns: Json
      }
      save_description_voice_profile: {
        Args: {
          p_approve?: boolean
          p_profile: Json
          p_reason?: string
          p_tenant_id: string
          p_version: string
        }
        Returns: Json
      }
      save_inspection_draft: {
        Args: { p_checklist: Json; p_inspection_id: string }
        Returns: Json
      }
      save_marketcheck_config:
        | {
            Args: {
              _day_of_week: number
              _enabled: boolean
              _frequency: string
              _max_vehicles: number
              _run_hour: number
              _source: string
              _tenant_id: string
            }
            Returns: undefined
          }
        | {
            Args: {
              _day_of_week: number
              _dealer_id: string
              _enabled: boolean
              _frequency: string
              _max_vehicles: number
              _run_hour: number
              _source: string
              _tenant_id: string
            }
            Returns: undefined
          }
      save_marketpass_branding: {
        Args: {
          _expected_revision: number
          _tenant_id: string
          _variant_id: string
        }
        Returns: Json
      }
      save_marketpass_rooftop_branding: {
        Args: {
          _expected_revision: number
          _store_id: string
          _tenant_id: string
          _variant_id: string
        }
        Returns: Json
      }
      schedule_compliance_forms_sweep: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      schedule_crawl_advertised_prices: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      schedule_description_reconcile: {
        Args: { p_schedule?: string }
        Returns: string
      }
      schedule_factory_sticker_sweep: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      schedule_files_inventory_worker: {
        Args: { _cron_expr?: string }
        Returns: number
      }
      schedule_ingest_orchestrate_sweep: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      schedule_marketcheck_sync: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      schedule_oem_document_copy_sweep: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      schedule_packet_backfill: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      schedule_passport_delivery_flush: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      schedule_reengage_abandoned_signings: {
        Args: {
          _cron_expr?: string
          _service_key?: string
          _supabase_url?: string
        }
        Returns: number
      }
      scheduler_post: {
        Args: { p_body: Json; p_function: string; p_timeout_ms: number }
        Returns: number
      }
      scheduler_rotate_secret: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      scheduler_secret_matches: { Args: { p_secret: string }; Returns: boolean }
      seed_recon_estimate_for_ingest: {
        Args: {
          _mode?: string
          _tenant_id: string
          _vehicle_listing_id: string
          _vin: string
          _ymm: string
        }
        Returns: Json
      }
      set_current_tenant_id: {
        Args: { _tenant_id: string }
        Returns: undefined
      }
      set_description_lock: {
        Args: {
          p_case_id: string
          p_channel_version_id?: string
          p_locked: boolean
          p_reason?: string
          p_scope: string
        }
        Returns: Json
      }
      set_equipment_status: {
        Args: { _item_id: string; _source?: string; _status: string }
        Returns: {
          created_at: string
          customer_status: string | null
          description: string | null
          disclosure_text: string | null
          display_order: number
          external_ref: string | null
          id: string
          installer_name: string | null
          is_included: boolean
          is_installed: boolean
          is_selected: boolean
          item_type: string
          name: string
          price: number
          proof_due_at: string | null
          status_changed_at: string
          status_changed_by: string | null
          updated_at: string
          vehicle_addendum_id: string
          workflow_status: string
        }
        SetofOptions: {
          from: "*"
          to: "vehicle_addendum_items"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_marketcheck_allowed: {
        Args: { _allowed: boolean; _tenant_id: string }
        Returns: undefined
      }
      set_repair_approval: {
        Args: { p_decision: string; p_failure_id: string }
        Returns: Json
      }
      set_tenant_member_role: {
        Args: { p_member_id: string; p_role: string }
        Returns: undefined
      }
      set_vehicle_lifecycle_gate: {
        Args: { p_reason?: string; p_state: string; p_vehicle_id: string }
        Returns: Json
      }
      sha256_hex: { Args: { t: string }; Returns: string }
      sign_deal_token: {
        Args: {
          _content_hash: string
          _customer_ip: string
          _esign_consent: Json
          _signed_payload: Json
          _token: string
          _user_agent: string
        }
        Returns: boolean
      }
      signing_funnel_summary: {
        Args: { _since_days?: number }
        Returns: {
          addendums_signed: number
          leads_captured: number
          links_opened: number
          signing_started: number
        }[]
      }
      store_enrichment_admit: {
        Args: {
          p_caller: string
          p_estimated_cost_usd?: number
          p_product: string
          p_reason?: string
          p_tenant_id: string
          p_vin: string
        }
        Returns: Json
      }
      store_enrichment_products: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      submit_detail_signoff: {
        Args: {
          _content_hash: string
          _detail_types: Json
          _esign_consent: Json
          _installs: Json
          _ip: string
          _is_third_party: boolean
          _notes: string
          _performer_name: string
          _performer_role?: string
          _photos: Json
          _provider_company: string
          _provider_contact: string
          _signature_data: string
          _token: string
          _user_agent: string
        }
        Returns: Json
      }
      submit_pdi_signoff: {
        Args: {
          _checklist: Json
          _content_hash: string
          _esign_consent: Json
          _ip: string
          _notes: string
          _performer_name: string
          _performer_role: string
          _result: string
          _signature_data: string
          _token: string
          _user_agent: string
        }
        Returns: Json
      }
      submit_recall_outcome_public: {
        Args: {
          _documents?: Json
          _employee_name: string
          _ip?: string
          _notes: string
          _outcome: string
          _ro_number: string
          _token: string
          _user_agent?: string
        }
        Returns: Json
      }
      submit_recall_service_outcome: {
        Args: {
          _documents?: Json
          _employee_name: string
          _notes: string
          _outcome: string
          _ro_number: string
          _service_date: string
          _task_id: string
        }
        Returns: string
      }
      submit_recon_estimate: {
        Args: {
          _auto_approve_under?: number
          _lines: Json
          _notes: string
          _submitted_by: string
          _submitted_role: string
          _token: string
        }
        Returns: Json
      }
      submit_safety_inspection: {
        Args: {
          _checklist: Json
          _content_hash: string
          _documents: Json
          _esign_consent: Json
          _failure_notes: string
          _inspector_name: string
          _ip: string
          _notes: string
          _result: string
          _signature_data: string
          _token: string
          _user_agent: string
        }
        Returns: Json
      }
      sweep_getready_install_safety_net: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      sweep_missing_get_ready: { Args: { _limit?: number }; Returns: Json }
      sweep_missing_intake_drafts: { Args: { _limit?: number }; Returns: Json }
      tenant_may_host_oem_documents: {
        Args: { _brand: string; _store_id?: string; _tenant_id: string }
        Returns: boolean
      }
      tenant_price_verification_on: {
        Args: { _tenant_id: string }
        Returns: boolean
      }
      tenant_role_in: {
        Args: { p_roles: string[]; p_tenant_id: string }
        Returns: boolean
      }
      transition_safety_inspection: {
        Args: {
          p_inspection_id: string
          p_new_state: string
          p_reason?: string
        }
        Returns: Json
      }
      try_acquire_service_lock: {
        Args: { _holder?: string; _key: string; _ttl_seconds?: number }
        Returns: boolean
      }
      unschedule_crawl_advertised_prices: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      unschedule_files_inventory_worker: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      unschedule_marketcheck_sync: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      unschedule_reengage_abandoned_signings: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      vehicle_evidence_counts: {
        Args: { p_instance: string; p_tenant: string; p_vin: string }
        Returns: boolean
      }
      vehicle_handover_role: { Args: { p_tenant: string }; Returns: boolean }
      vehicle_history_apply_identity_correction: {
        Args: { p_id: string }
        Returns: Json
      }
      vehicle_history_audit_write: {
        Args: {
          p_action: string
          p_after: Json
          p_before: Json
          p_entity_id: string
          p_entity_type: string
          p_reason: string
          p_tenant: string
        }
        Returns: undefined
      }
      vehicle_history_backfill_tenant: {
        Args: { p_dry_run?: boolean; p_tenant: string }
        Returns: Json
      }
      vehicle_history_can_read: {
        Args: {
          p_grant: Omit<
            Database["public"]["Tables"]["vehicle_access_grants"]["Row"],
            Database["public"]["Tables"]["vehicle_access_grants"]["ComputedFields"]
          >
          p_record_at: string
          p_record_instance: string
          p_scope: string
        }
        Returns: boolean
      }
      vehicle_history_effective_setting: {
        Args: { p_key: string; p_store: string; p_tenant: string }
        Returns: Json
      }
      vehicle_history_end_access: {
        Args: {
          p_effective_at: string
          p_grant_id: string
          p_mode: string
          p_reason: string
        }
        Returns: undefined
      }
      vehicle_history_flag: {
        Args: { p_key: string; p_store: string; p_tenant: string }
        Returns: boolean
      }
      vehicle_history_flag_reappearance: {
        Args: {
          p_listing_id: string
          p_ref: string
          p_source: string
          p_store: string
          p_tenant: string
          p_vin: string
        }
        Returns: string
      }
      vehicle_history_grant_access: {
        Args: {
          p_ends_at: string
          p_instance_id: string
          p_purpose: string
          p_relationship: string
          p_scopes: string[]
          p_starts_at: string
          p_subject_ref: string
          p_subject_user: string
          p_tenant: string
          p_verification: string
          p_vin: string
        }
        Returns: string
      }
      vehicle_history_is_manager: {
        Args: { p_tenant: string }
        Returns: boolean
      }
      vehicle_history_is_platform_admin: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      vehicle_history_is_service: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      vehicle_history_next_state: {
        Args: { p_from: string; p_milestone: string }
        Returns: string
      }
      vehicle_history_owner_view: { Args: { p_vin: string }; Returns: Json }
      vehicle_history_record_milestone: {
        Args: {
          p_causation_event_id?: string
          p_corrects_id?: string
          p_idempotency_key?: string
          p_instance_id: string
          p_milestone: string
          p_occurred_at: string
          p_occurred_tz: string
          p_reason: string
          p_source: string
          p_source_ref: string
          p_source_revision?: number
        }
        Returns: Json
      }
      vehicle_history_resolve_reappearance: {
        Args: { p_decision: string; p_reason: string; p_review_id: string }
        Returns: Json
      }
      vehicle_history_set_setting: {
        Args: {
          p_expected_version: number
          p_key: string
          p_reason: string
          p_scope_id: string
          p_scope_type: string
          p_value: Json
        }
        Returns: Json
      }
      vehicle_history_set_transaction_retention: {
        Args: { p_grant_id: string; p_reason: string; p_until: string }
        Returns: undefined
      }
      vehicle_instance_evidence_tables: {
        Args: Record<PropertyKey, never>
        Returns: {
          table_name: string
          vin_column: string
        }[]
      }
      vehicle_instance_is_platform_operator: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      vehicle_instance_isolation_backfill: {
        Args: { p_apply?: boolean; p_gap_days?: number; p_tenant: string }
        Returns: Json
      }
      vehicle_instance_isolation_enforce: {
        Args: { p_on: boolean; p_tenant: string }
        Returns: Json
      }
      vehicle_instance_isolation_enforced: {
        Args: { p_tenant: string }
        Returns: boolean
      }
      vehicle_instance_relink_evidence: {
        Args: {
          p_instance_id: string
          p_reason: string
          p_row_id: string
          p_table: string
        }
        Returns: Json
      }
      vendor_assigned_lines: {
        Args: { p_tenant_id: string }
        Returns: {
          accessory: Json
          delivery_target: string
          item: Json
          record_id: string
          stock_number: string
          vin: string
          ymm: string
        }[]
      }
      vendor_update_assigned_line: {
        Args: { p_item_id: string; p_patch: Json; p_record_id: string }
        Returns: undefined
      }
      verify_addendum_price: {
        Args: { _addendum_id: string; _tolerance?: number }
        Returns: string
      }
      verify_audit_chain: {
        Args: { _store_id: string }
        Returns: {
          first_break_at: string
          first_break_id: string
          total: number
          verified: number
        }[]
      }
      watch_price: {
        Args: { _email: string; _name?: string; _slug: string }
        Returns: Json
      }
    }
    Enums: {
      app_role: "admin" | "user"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user"],
    },
  },
} as const
