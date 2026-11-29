'use strict';

// POST /api/kit-portal { slug, token } → portal de Stripe del Kit.
// La lógica vive en kit-checkout.js (misma auth y mismos textos).

const stripeLib = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { makePortalHandler } = require('./kit-checkout');

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const stripe = process.env.STRIPE_SECRET_KEY ? stripeLib(process.env.STRIPE_SECRET_KEY) : null;

exports.handler = makePortalHandler(stripe, db);
exports.makeHandler = makePortalHandler;
