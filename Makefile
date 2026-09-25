.PHONY: deploy deploy-chrome deploy-firefox bump-browser-version

bump-browser-version:
	node scripts/bump-browser-version.js

deploy: bump-browser-version
	npm run deploy

deploy-chrome: bump-browser-version
	npm run deploy:chrome

deploy-firefox: bump-browser-version
	npm run deploy:firefox
