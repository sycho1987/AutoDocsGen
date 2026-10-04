-- 로컬 개발용 롤/DB 생성. 운영 환경에는 이 비밀번호를 그대로 쓰지 마세요.
CREATE ROLE autodocsgen WITH LOGIN PASSWORD 'autodocsgen_dev';
CREATE DATABASE autodocsgen OWNER autodocsgen;
