# Privacy Policy for Marketplace Deal Checker

**Last updated:** April 13, 2026

## Overview

Marketplace Deal Checker is a browser extension that compares Facebook Marketplace listing prices against eBay sold data. This privacy policy explains what data the extension accesses and how it is handled.

## Data Collection

**This extension does not collect, store, or transmit any personal data.**

## What the Extension Accesses

- **Listing titles and prices** from Facebook Marketplace pages you visit. This data is used solely to search eBay for comparable sold items.
- **eBay search results** are fetched by opening background browser tabs to eBay's public search pages. No eBay account is required.

## Data Storage

- **Price cache**: Lookup results are cached in your browser's local memory for 30 minutes to avoid redundant searches. This cache is cleared when you close your browser.
- **Preferences**: Your on/off toggle setting is stored locally using Chrome's storage API.

## Data Sharing

This extension does not transmit any data to any third-party server, analytics service, or external endpoint. All processing happens entirely within your browser.

## Permissions

| Permission | Purpose |
|------------|---------|
| activeTab | Read listing data from the Facebook Marketplace page you are viewing |
| storage | Save your on/off preference locally |
| tabs | Open background tabs to eBay for price lookups |
| scripting | Extract price data from eBay search result pages |

## Third-Party Services

The extension accesses **eBay.com** public search pages to retrieve sold item prices. No eBay account or API key is used. These searches are performed using standard browser navigation, identical to you manually searching eBay.

## Changes to This Policy

Any changes to this privacy policy will be reflected in the extension's GitHub repository and updated here with a new date.

## Contact

For questions about this privacy policy, please open an issue on the project's GitHub repository:
https://github.com/SinhSinhAn/fb-deal-checker
